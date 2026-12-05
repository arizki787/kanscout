import Kernel, { APIError } from "@onkernel/sdk";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";
import { parseAllowedScoutedUrl } from "@/lib/agent/inspect-form";
import type {
  SubmissionResult,
  SubmissionStepEvent,
  SupportedAgentJobSource,
} from "@/lib/agent/types";
import type { AgentFormField } from "@/lib/models/models.types";

const NAVIGATION_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 10_000;
const FIELD_ACTION_TIMEOUT_MS = 3_500;
const FIELD_INSPECT_TIMEOUT_MS = 2_500;
const POST_SUBMIT_WAIT_MS = 4_000;
const COOKIE_DISMISS_TIMEOUT_MS = 2_500;
export const LIVE_VIEW_TTL_SECONDS = 300;

const VALID_KERNEL_REGIONS = new Set([
  "us-east",
  "us-west",
  "eu-west",
  "ap-southeast",
] as const);

type KernelBrowserRegion = "us-east" | "us-west" | "eu-west" | "ap-southeast";

function getConfiguredKernelRegion(): KernelBrowserRegion | undefined {
  const raw = process.env.KERNEL_BROWSER_REGION?.trim().toLowerCase();
  if (raw && VALID_KERNEL_REGIONS.has(raw as KernelBrowserRegion)) {
    return raw as KernelBrowserRegion;
  }
  return undefined;
}

const COOKIE_BANNER_SELECTORS = [
  '[data-ui="cookie-consent"]',
  "#onetrust-banner-sdk",
  "#CybotCookiebotDialog",
  ".osano-cm-dialog",
  ".cc-banner",
  '[id="cookie-banner"]',
  '[class*="cookie-banner" i]',
  '[role="dialog"][aria-label*="cookie" i]',
  '[role="alertdialog"][aria-label*="cookie" i]',
  '[role="region"][aria-label*="cookie" i]',
] as const;

const VISIBLE_COOKIE_BANNER_SELECTOR = COOKIE_BANNER_SELECTORS.map(
  (selector) => `${selector}:visible`,
).join(", ");

const EXPLICIT_COOKIE_DISMISS_SELECTORS = [
  '[data-ui="cookie-consent-accept"]',
  '[data-ui="cookie-consent-essential"]',
  '[data-ui="cookie-consent-reject"]',
  '[data-ui="cookie-consent-decline"]',
  '[data-ui="cookie-consent-close"]',
  "#onetrust-accept-btn-handler",
  "#onetrust-reject-all-handler",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#CybotCookiebotDialogBodyButtonAccept",
  "#CybotCookiebotDialogBodyButtonDecline",
  ".osano-cm-accept-all",
  ".osano-cm-denyAll",
  "button.cc-dismiss",
  "a.cc-dismiss",
] as const;

const COOKIE_PRIMARY_ACTION_TEXT =
  /\b(accept|allow|agree|got it|dismiss|reject|decline)\b/i;
const COOKIE_SETTINGS_EXCLUSION_TEXT =
  /\b(manage|customi[sz]e|learn more|policy)\b/i;
const COOKIE_FALLBACK_ACTION_TEXT =
  /^(ok|okay|essential(\s+cookies)?(\s+only)?|necessary(\s+cookies)?(\s+only)?)$/i;

export interface SubmitJobFormParams {
  applyUrl: string;
  fields: AgentFormField[];
  resumeBuffer: Buffer;
  resumeFileName: string;
  onStep?: (step: SubmissionStepEvent) => Promise<void> | void;
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function isKernelConcurrencyError(error: unknown): boolean {
  if (error instanceof APIError) {
    if (error.status === 429 || error.status === 409 || error.status === 503) {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /concurrent|concurrency|rate\s*limit|too many|capacity|quota/i.test(
    message,
  );
}

export async function deleteKernelBrowserSafe(sessionId: string): Promise<void> {
  const kernelApiKey = process.env.KERNEL_API_KEY?.trim();
  if (!kernelApiKey || !sessionId) return;
  const kernel = new Kernel({ apiKey: kernelApiKey });
  await kernel.browsers.deleteByID(sessionId).catch((cleanupError) => {
    console.error(
      `[Agent Submit] Failed to delete Kernel browser ${sessionId}:`,
      cleanupError,
    );
  });
}

async function isApplicationConfirmed(page: Page): Promise<boolean> {
  const postSubmitText = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  const postSubmitUrl = page.url();

  return (
    /\/(confirmation|thank|submitted)/i.test(postSubmitUrl) ||
    /thank you for applying|application has been submitted|we(?:'ve| have) received your application|your application was sent|application submitted/i.test(
      postSubmitText,
    )
  );
}

async function detectCaptchaGate(page: Page): Promise<boolean> {
  const captchaSelector = [
    'iframe[src*="recaptcha"]',
    'iframe[src*="hcaptcha"]',
    'iframe[src*="turnstile"]',
    'iframe[title*="reCAPTCHA" i]',
    'iframe[title*="hCaptcha" i]',
    ".g-recaptcha",
    ".h-captcha",
    ".cf-turnstile",
    "[data-sitekey]",
  ].join(", ");

  const matchingWidgets = await page.locator(captchaSelector).count();
  if (matchingWidgets > 0) {
    const firstVisible = await page
      .locator(captchaSelector)
      .first()
      .isVisible()
      .catch(() => false);
    if (firstVisible) return true;

    // Cloudflare Turnstile / hCaptcha challenge iframes may report hidden dimensions
    // while still gating submission.
    const hasChallengeFrame = page
      .frames()
      .some((frame) =>
        /recaptcha\/api2\/bframe|hcaptcha\.com|challenges\.cloudflare\.com/i.test(
          frame.url(),
        ),
      );
    if (hasChallengeFrame) return true;
  }

  const bodyText = await page
    .locator("body")
    .innerText()
    .catch(() => "");
  return /verify you are human|complete the captcha|checking your browser|enable javascript and cookies to continue/i.test(
    bodyText,
  );
}

async function detectLoginGate(page: Page): Promise<boolean> {
  const currentUrl = page.url();
  if (/\/(login|signin|sign_in|sign-in)\b/i.test(currentUrl)) return true;

  const passwordInput = page.locator('input[type="password"]:visible');
  return (await passwordInput.count()) > 0;
}

async function clickAndWaitForBannerHidden(
  banner: Locator,
  button: Locator,
): Promise<boolean> {
  await button
    .click({ timeout: COOKIE_DISMISS_TIMEOUT_MS })
    .catch(() => undefined);
  return banner
    .waitFor({ state: "hidden", timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
}

export async function dismissCookieBanner(banner: Locator): Promise<boolean> {
  const isVisible = await banner.isVisible().catch(() => false);
  if (!isVisible) return false;

  for (const selector of EXPLICIT_COOKIE_DISMISS_SELECTORS) {
    const button = banner.locator(selector).first();
    if (await button.isVisible().catch(() => false)) {
      if (await clickAndWaitForBannerHidden(banner, button)) return true;
    }
  }

  const interactiveElements = banner.locator(
    'button, a[role="button"], input[type="button"], input[type="submit"]',
  );

  const primaryActionButton = interactiveElements
    .filter({ hasText: COOKIE_PRIMARY_ACTION_TEXT })
    .filter({ hasNotText: COOKIE_SETTINGS_EXCLUSION_TEXT })
    .first();

  if (await primaryActionButton.isVisible().catch(() => false)) {
    if (await clickAndWaitForBannerHidden(banner, primaryActionButton)) {
      return true;
    }
  }

  const fallbackActionButton = interactiveElements
    .filter({ hasText: COOKIE_FALLBACK_ACTION_TEXT })
    .first();

  if (await fallbackActionButton.isVisible().catch(() => false)) {
    if (await clickAndWaitForBannerHidden(banner, fallbackActionButton)) {
      return true;
    }
  }

  const closeButton = banner
    .locator('button[aria-label*="close" i], button[aria-label*="dismiss" i]')
    .first();

  if (await closeButton.isVisible().catch(() => false)) {
    return clickAndWaitForBannerHidden(banner, closeButton);
  }

  return false;
}

export async function dismissCookieBanners(page: Page): Promise<boolean> {
  const visibleBanners = page.locator(VISIBLE_COOKIE_BANNER_SELECTOR);
  if ((await visibleBanners.count().catch(() => 0)) === 0) {
    return false;
  }

  let dismissedAny = false;
  for (const selector of COOKIE_BANNER_SELECTORS) {
    const banner = page.locator(`${selector}:visible`).first();
    if (await banner.isVisible().catch(() => false)) {
      const dismissed = await dismissCookieBanner(banner);
      if (dismissed) dismissedAny = true;
    }
  }

  return dismissedAny;
}

export async function registerCookieBannerHandlers(page: Page): Promise<void> {
  const cookieOverlay = page.locator(VISIBLE_COOKIE_BANNER_SELECTOR).first();
  await page.addLocatorHandler(
    cookieOverlay,
    async (banner) => {
      await dismissCookieBanner(banner);
    },
    { times: 3, noWaitAfter: true },
  );
}

async function revealApplicationFormIfNeeded(
  page: Page,
  source: SupportedAgentJobSource,
): Promise<void> {
  const hasFileInput = (await page.locator('input[type="file"]').count()) > 0;
  if (hasFileInput) return;

  if (source === "greenhouse" || source === "workable") {
    const applyTrigger = page
      .locator(
        'a[href*="#app"], button:has-text("Apply for this job"), a:has-text("Apply for this job"), button:has-text("Apply now"), a:has-text("Apply now")',
      )
      .first();

    if (await applyTrigger.isVisible().catch(() => false)) {
      await applyTrigger.click({ timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
      await page.waitForTimeout(1_000);
    }
  }
}

async function findFieldLocator(
  page: Page,
  field: AgentFormField,
): Promise<Locator | null> {
  const escapedName = escapeAttrValue(field.name);
  const escapedId = escapeAttrValue(field.id);
  const primarySelector =
    escapedName === escapedId
      ? `[name="${escapedName}"]:not([type="hidden"]), [id="${escapedName}"]:not([type="hidden"])`
      : `[name="${escapedName}"]:not([type="hidden"]), [id="${escapedId}"]:not([type="hidden"])`;

  const byAttr = page.locator(primarySelector).first();
  if ((await byAttr.count()) > 0) return byAttr;

  if (field.id.startsWith("demographic_")) {
    const numericId = escapeAttrValue(field.id.slice("demographic_".length));
    const byDemographicId = page
      .locator(
        `[id="${numericId}"]:not([type="hidden"]), [id*="demographic"][id*="${numericId}"]:not([type="hidden"])`,
      )
      .first();
    if ((await byDemographicId.count()) > 0) return byDemographicId;
  }

  if (
    field.type === "select" ||
    field.type === "multiselect" ||
    field.type === "boolean"
  ) {
    const byComboboxRole = page
      .getByRole("combobox", { name: field.label })
      .first();
    if ((await byComboboxRole.count()) > 0) return byComboboxRole;
  }

  const byLabel = page.getByLabel(field.label, { exact: false }).first();
  if ((await byLabel.count()) > 0) return byLabel;

  return null;
}

export async function fillComboboxOption(
  page: Page,
  locator: Locator,
  optionLabel: string,
): Promise<boolean> {
  const trimmed = optionLabel.trim();
  if (!trimmed) return false;

  await locator
    .scrollIntoViewIfNeeded({ timeout: FIELD_INSPECT_TIMEOUT_MS })
    .catch(() => undefined);
  await locator
    .click({ timeout: FIELD_ACTION_TIMEOUT_MS })
    .catch(() => undefined);

  const tagName = await locator
    .evaluate((el) => el.tagName.toLowerCase(), undefined, {
      timeout: FIELD_INSPECT_TIMEOUT_MS,
    })
    .catch(() => "");
  if (tagName === "input") {
    await locator
      .fill(trimmed, { timeout: FIELD_ACTION_TIMEOUT_MS })
      .catch(() => undefined);
  }

  const exactOption = page
    .getByRole("option", { name: trimmed, exact: true })
    .first();
  if ((await exactOption.count().catch(() => 0)) > 0) {
    await exactOption
      .click({ timeout: FIELD_ACTION_TIMEOUT_MS })
      .catch(() => undefined);
    return true;
  }

  const fuzzyOption = page.getByRole("option", { name: trimmed }).first();
  if ((await fuzzyOption.count().catch(() => 0)) > 0) {
    await fuzzyOption
      .click({ timeout: FIELD_ACTION_TIMEOUT_MS })
      .catch(() => undefined);
    return true;
  }

  if (tagName === "input") {
    await page.keyboard.press("Enter").catch(() => undefined);
    return true;
  }

  return false;
}

interface FieldElementMeta {
  tagName: string;
  inputType: string;
  isCombobox: boolean;
}

async function inspectFieldElement(
  locator: Locator,
): Promise<FieldElementMeta> {
  return locator
    .evaluate(
      (el) => {
        const tagName = el.tagName.toLowerCase();
        const role = el.getAttribute("role");
        const autoComplete = el.getAttribute("aria-autocomplete");
        const inputType = (el.getAttribute("type") ?? "").toLowerCase();
        return {
          tagName,
          inputType,
          isCombobox: role === "combobox" || autoComplete === "list",
        };
      },
      undefined,
      { timeout: FIELD_INSPECT_TIMEOUT_MS },
    )
    .catch(() => ({ tagName: "", inputType: "", isCombobox: false }));
}

async function fillSingleField(page: Page, field: AgentFormField): Promise<void> {
  if (field.answer === null || field.answer === undefined) return;
  if (field.name === "resume_text") return;

  if (field.name === "cover_letter_text") {
    const manualBtn = page
      .locator('button:has-text("Enter manually")')
      .nth(1);
    if (await manualBtn.isVisible().catch(() => false)) {
      await manualBtn
        .click({ timeout: FIELD_ACTION_TIMEOUT_MS })
        .catch(() => undefined);
    }
  }

  const locator = await findFieldLocator(page, field);
  if (!locator) return;

  const { tagName, inputType, isCombobox } = await inspectFieldElement(locator);

  if (field.type === "boolean") {
    const targetBool = Boolean(field.answer);
    if (isCombobox) {
      await fillComboboxOption(page, locator, targetBool ? "Yes" : "No");
      return;
    }

    if (tagName === "select") {
      const optionVal = await locator
        .evaluate(
          (el, isTrue) => {
            const select = el as HTMLSelectElement;
            const opts = Array.from(select.options);
            const match = opts.find((o) =>
              isTrue
                ? /^(yes|true|1)$/i.test(o.text.trim()) ||
                  /^(yes|true|1)$/i.test(o.value.trim())
                : /^(no|false|0)$/i.test(o.text.trim()) ||
                  /^(no|false|0)$/i.test(o.value.trim()),
            );
            return match?.value ?? null;
          },
          targetBool,
          { timeout: FIELD_INSPECT_TIMEOUT_MS },
        )
        .catch(() => null);
      if (optionVal !== null) {
        await locator
          .selectOption(optionVal, { timeout: FIELD_ACTION_TIMEOUT_MS })
          .catch(() => undefined);
      } else {
        await locator
          .selectOption(
            { label: targetBool ? "Yes" : "No" },
            { timeout: FIELD_ACTION_TIMEOUT_MS },
          )
          .catch(() => undefined);
      }
      return;
    }

    if (inputType === "checkbox") {
      await locator
        .setChecked(targetBool, { timeout: FIELD_ACTION_TIMEOUT_MS })
        .catch(() => undefined);
      return;
    }

    if (inputType === "radio") {
      const radioLabel = targetBool ? /yes|true/i : /no|false/i;
      const groupRadio = page
        .locator(`[name="${escapeAttrValue(field.name)}"]`)
        .filter({ hasText: radioLabel })
        .first();
      if ((await groupRadio.count()) > 0) {
        await groupRadio
          .check({ timeout: FIELD_ACTION_TIMEOUT_MS })
          .catch(() => undefined);
      }
      return;
    }
  }

  if (field.type === "select" && typeof field.answer === "string") {
    const optLabel =
      field.options?.find((o) => o.value === field.answer)?.label ??
      field.answer;

    if (isCombobox) {
      await fillComboboxOption(page, locator, optLabel);
      return;
    }

    if (tagName === "select") {
      await locator
        .selectOption(field.answer, { timeout: FIELD_ACTION_TIMEOUT_MS })
        .catch(async () => {
          await locator
            .selectOption(
              { label: optLabel },
              { timeout: FIELD_ACTION_TIMEOUT_MS },
            )
            .catch(() => undefined);
        });
      return;
    }

    if (inputType === "radio") {
      const radioOption = page
        .locator(
          `[name="${escapeAttrValue(field.name)}"][value="${escapeAttrValue(field.answer)}"]`,
        )
        .first();
      if ((await radioOption.count()) > 0) {
        await radioOption
          .check({ timeout: FIELD_ACTION_TIMEOUT_MS })
          .catch(() => undefined);
      }
      return;
    }

    await locator
      .fill(field.answer, { timeout: FIELD_ACTION_TIMEOUT_MS })
      .catch(() => undefined);
    return;
  }

  if (field.type === "multiselect" && Array.isArray(field.answer)) {
    if (isCombobox) {
      for (const val of field.answer) {
        const optLabel =
          field.options?.find((o) => o.value === val)?.label ?? val;
        await fillComboboxOption(page, locator, optLabel);
      }
      return;
    }

    if (tagName === "select") {
      await locator
        .selectOption(field.answer, { timeout: FIELD_ACTION_TIMEOUT_MS })
        .catch(() => undefined);
      return;
    }
    for (const val of field.answer) {
      const checkbox = page
        .locator(
          `[name="${escapeAttrValue(field.name)}"][value="${escapeAttrValue(val)}"]`,
        )
        .first();
      if ((await checkbox.count()) > 0) {
        await checkbox
          .check({ timeout: FIELD_ACTION_TIMEOUT_MS })
          .catch(() => undefined);
      }
    }
    return;
  }

  if (typeof field.answer === "string" && field.answer.trim()) {
    await locator
      .fill(field.answer, { timeout: FIELD_ACTION_TIMEOUT_MS })
      .catch(() => undefined);
  }
}

async function attachResumePdf(
  page: Page,
  resumeFileName: string,
  resumeBuffer: Buffer,
): Promise<boolean> {
  const resumeSelectors = [
    'input[type="file"][name*="resume" i]',
    'input[type="file"][id*="resume" i]',
    'input[type="file"][data-field*="resume" i]',
    'input[type="file"]',
  ];

  for (const selector of resumeSelectors) {
    const input = page.locator(selector).first();
    if ((await input.count()) > 0) {
      await input.setInputFiles(
        {
          name: resumeFileName,
          mimeType: "application/pdf",
          buffer: resumeBuffer,
        },
        { timeout: ACTION_TIMEOUT_MS },
      );
      return true;
    }
  }

  return false;
}

async function createLiveViewHandoff(
  kernel: Kernel,
  sessionId: string,
  fallbackUrl?: string,
): Promise<{ liveViewUrl: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + LIVE_VIEW_TTL_SECONDS * 1000);
  try {
    const view = await kernel.browsers.liveView.create(sessionId, {
      scope: "control",
      ttl_seconds: LIVE_VIEW_TTL_SECONDS,
    });
    return {
      liveViewUrl: view.url,
      expiresAt: view.expires_at ? new Date(view.expires_at) : expiresAt,
    };
  } catch (err) {
    if (fallbackUrl) {
      return { liveViewUrl: fallbackUrl, expiresAt };
    }
    throw err;
  }
}

export async function submitJobFormWithKernel({
  applyUrl,
  fields,
  resumeBuffer,
  resumeFileName,
  onStep,
}: SubmitJobFormParams): Promise<SubmissionResult> {
  const { url, source } = parseAllowedScoutedUrl(applyUrl);

  if (source === "wellfound") {
    return {
      status: "blocked",
      reason:
        "Wellfound requires signing into your personal Wellfound account to submit applications.",
    };
  }

  const kernelApiKey = process.env.KERNEL_API_KEY?.trim();
  if (!kernelApiKey) {
    return {
      status: "failed",
      reason:
        "KERNEL_API_KEY is not configured on the server. Add it to .env.local to submit applications via Kernel cloud browsers.",
    };
  }

  const kernel = new Kernel({ apiKey: kernelApiKey });
  let sessionId: string | null = null;
  let browser: Browser | null = null;
  let keepBrowserAlive = false;

  try {
    await onStep?.({
      key: "kernel_connect",
      label: "Provisioning Kernel cloud browser",
      status: "running",
    });

    const kernelRegion = getConfiguredKernelRegion();
    const baseCreateParams = {
      headless: false,
      captcha_solver: { enabled: false },
      timeout_seconds: LIVE_VIEW_TTL_SECONDS,
      viewport: { width: 1280, height: 800, refresh_rate: 25 },
    };

    let kernelBrowser;
    try {
      kernelBrowser = await kernel.browsers.create({
        ...baseCreateParams,
        ...(kernelRegion ? { region: kernelRegion } : {}),
      });
    } catch (createError) {
      if (
        kernelRegion &&
        createError instanceof APIError &&
        createError.status === 403
      ) {
        try {
          kernelBrowser = await kernel.browsers.create(baseCreateParams);
        } catch (retryError) {
          if (isKernelConcurrencyError(retryError)) {
            return {
              status: "busy",
              reason:
                "All cloud browser agents are currently busy (concurrency limit reached). Please wait a moment and try again.",
            };
          }
          throw retryError;
        }
      } else if (isKernelConcurrencyError(createError)) {
        return {
          status: "busy",
          reason:
            "All cloud browser agents are currently busy (concurrency limit reached). Please wait a moment and try again.",
        };
      } else {
        throw createError;
      }
    }

    sessionId = kernelBrowser.session_id;

    browser = await chromium.connectOverCDP(kernelBrowser.cdp_ws_url);
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = context.pages()[0] ?? (await context.newPage());

    await onStep?.({
      key: "kernel_connect",
      label: "Connected to Kernel cloud browser",
      status: "done",
    });

    await onStep?.({
      key: "open_form",
      label: "Opening application page",
      detail: url.hostname,
      status: "running",
    });

    await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await dismissCookieBanners(page);
    await registerCookieBannerHandlers(page);
    await revealApplicationFormIfNeeded(page, source);

    if (await detectLoginGate(page)) {
      return {
        status: "blocked",
        reason: "This employer's form requires signing into an external account.",
      };
    }

    await onStep?.({
      key: "open_form",
      label: "Loaded application form",
      status: "done",
    });

    await onStep?.({
      key: "fill_form",
      label: "Filling reviewed answers and attaching resume",
      detail: `${fields.filter((f) => f.answer !== null).length} fields · ${resumeFileName}`,
      status: "running",
    });

    const resumeAttached = await attachResumePdf(
      page,
      resumeFileName,
      resumeBuffer,
    );
    if (!resumeAttached) {
      if (await detectCaptchaGate(page)) {
        const handoff = await createLiveViewHandoff(
          kernel,
          sessionId,
          kernelBrowser.browser_live_view_url,
        );
        keepBrowserAlive = true;
        return {
          status: "awaiting_captcha",
          sessionId,
          liveViewUrl: handoff.liveViewUrl,
          expiresAt: handoff.expiresAt,
          reason:
            "CAPTCHA verification is blocking the form. Complete the challenge in the live browser.",
        };
      }
      return {
        status: "failed",
        reason: "Could not locate a resume file upload input on this application page.",
      };
    }

    for (const field of fields) {
      await fillSingleField(page, field);
    }

    await onStep?.({
      key: "fill_form",
      label: "Filled application fields and attached resume PDF",
      status: "done",
    });

    const captchaBeforeSubmit = await detectCaptchaGate(page);

    await onStep?.({
      key: "submit_form",
      label: captchaBeforeSubmit
        ? "Waiting for CAPTCHA verification"
        : "Submitting application",
      status: "running",
    });

    if (captchaBeforeSubmit) {
      const handoff = await createLiveViewHandoff(
        kernel,
        sessionId,
        kernelBrowser.browser_live_view_url,
      );
      keepBrowserAlive = true;
      return {
        status: "awaiting_captcha",
        sessionId,
        liveViewUrl: handoff.liveViewUrl,
        expiresAt: handoff.expiresAt,
        reason:
          "Your form and Resume PDF are filled. Complete the CAPTCHA verification in the live browser and click Submit.",
      };
    }

    const submitButton = page
      .locator(
        'button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Submit application"):visible, button:has-text("Submit Application"):visible',
      )
      .first();

    if ((await submitButton.count()) === 0) {
      return {
        status: "failed",
        reason: "Could not locate the Submit button on the application form.",
      };
    }

    await Promise.all([
      page
        .waitForLoadState("domcontentloaded", { timeout: POST_SUBMIT_WAIT_MS })
        .catch(() => undefined),
      submitButton.click({ timeout: ACTION_TIMEOUT_MS }),
    ]);

    await page.waitForTimeout(1_500);

    if (await isApplicationConfirmed(page)) {
      return {
        status: "submitted",
        confirmationText: "Employer ATS confirmed receipt of your application.",
      };
    }

    if (await detectCaptchaGate(page)) {
      const handoff = await createLiveViewHandoff(
        kernel,
        sessionId,
        kernelBrowser.browser_live_view_url,
      );
      keepBrowserAlive = true;
      return {
        status: "awaiting_captcha",
        sessionId,
        liveViewUrl: handoff.liveViewUrl,
        expiresAt: handoff.expiresAt,
        reason:
          "CAPTCHA verification was triggered on submit. Complete the challenge in the live browser and click Submit.",
      };
    }

    const validationError = await page
      .locator(
        '[aria-invalid="true"], .field-error:visible, .error-message:visible, [role="alert"]:visible',
      )
      .first()
      .innerText()
      .catch(() => "");

    if (validationError.trim()) {
      return {
        status: "failed",
        reason: `Employer form reported a validation error: ${validationError.trim().slice(0, 240)}`,
      };
    }

    return {
      status: "failed",
      reason:
        "Submission could not be confirmed on the ATS page. Please verify or apply manually.",
    };
  } catch (error) {
    if (isKernelConcurrencyError(error)) {
      return {
        status: "busy",
        reason:
          "All cloud browser agents are currently busy (concurrency limit reached). Please wait a moment and try again.",
      };
    }
    return {
      status: "failed",
      reason:
        error instanceof Error
          ? error.message
          : "Unexpected error during cloud browser submission.",
    };
  } finally {
    await browser?.close().catch(() => undefined);
    if (sessionId && !keepBrowserAlive) {
      await deleteKernelBrowserSafe(sessionId);
    }
  }
}

export type LiveVerifyResult =
  | { status: "submitted"; confirmationText: string }
  | { status: "still_captcha"; reason: string }
  | { status: "expired" | "failed"; reason: string };

export async function verifyOrCompleteLiveSubmission(
  sessionId: string,
): Promise<LiveVerifyResult> {
  const kernelApiKey = process.env.KERNEL_API_KEY?.trim();
  if (!kernelApiKey) {
    return {
      status: "failed",
      reason: "KERNEL_API_KEY is not configured on the server.",
    };
  }

  const kernel = new Kernel({ apiKey: kernelApiKey });
  let browser: Browser | null = null;
  let keepBrowserAlive = false;

  try {
    let retrieved;
    try {
      retrieved = await kernel.browsers.retrieve(sessionId);
    } catch (err) {
      if (err instanceof APIError && err.status === 404) {
        return {
          status: "expired",
          reason:
            "The live browser session has expired. Click Approve & Submit to start a new session.",
        };
      }
      throw err;
    }

    browser = await chromium.connectOverCDP(retrieved.cdp_ws_url);
    const context = browser.contexts()[0];
    const page = context?.pages()[0];
    if (!page) {
      return {
        status: "expired",
        reason:
          "The live browser tab is no longer open. Click Approve & Submit to start a new session.",
      };
    }

    if (await isApplicationConfirmed(page)) {
      return {
        status: "submitted",
        confirmationText: "Employer ATS confirmed receipt of your application.",
      };
    }

    if (await detectCaptchaGate(page)) {
      keepBrowserAlive = true;
      return {
        status: "still_captcha",
        reason:
          "CAPTCHA verification still appears active. Please complete the challenge and click Submit in the live browser.",
      };
    }

    const submitButton = page
      .locator(
        'button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Submit application"):visible, button:has-text("Submit Application"):visible',
      )
      .first();

    if ((await submitButton.count()) > 0) {
      await Promise.all([
        page
          .waitForLoadState("domcontentloaded", { timeout: POST_SUBMIT_WAIT_MS })
          .catch(() => undefined),
        submitButton.click({ timeout: ACTION_TIMEOUT_MS }),
      ]);
      await page.waitForTimeout(1_500);

      if (await isApplicationConfirmed(page)) {
        return {
          status: "submitted",
          confirmationText:
            "Employer ATS confirmed receipt of your application.",
        };
      }

      if (await detectCaptchaGate(page)) {
        keepBrowserAlive = true;
        return {
          status: "still_captcha",
          reason:
            "CAPTCHA verification re-appeared on submit. Please complete it in the live browser.",
        };
      }
    }

    const validationError = await page
      .locator(
        '[aria-invalid="true"], .field-error:visible, .error-message:visible, [role="alert"]:visible',
      )
      .first()
      .innerText()
      .catch(() => "");

    if (validationError.trim()) {
      return {
        status: "failed",
        reason: `Employer form reported a validation error: ${validationError.trim().slice(0, 240)}`,
      };
    }

    return {
      status: "failed",
      reason:
        "Submission could not be confirmed on the ATS page. Please retry or apply manually.",
    };
  } catch (error) {
    return {
      status: "failed",
      reason:
        error instanceof Error
          ? error.message
          : "Unable to verify live browser session.",
    };
  } finally {
    await browser?.close().catch(() => undefined);
    if (!keepBrowserAlive) {
      await deleteKernelBrowserSafe(sessionId);
    }
  }
}
