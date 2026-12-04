import Kernel from "@onkernel/sdk";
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
const COOKIE_DISMISS_TIMEOUT_MS = 2_500;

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
  const byName = page.locator(`[name="${escapeAttrValue(field.name)}"]`).first();
  if ((await byName.count()) > 0) return byName;

  const byId = page.locator(`[id="${escapeAttrValue(field.id)}"]`).first();
  if ((await byId.count()) > 0) return byId;

  const byLabel = page.getByLabel(field.label, { exact: false }).first();
  if ((await byLabel.count()) > 0) return byLabel;

  return null;
}

async function fillSingleField(page: Page, field: AgentFormField): Promise<void> {
  if (field.answer === null || field.answer === undefined) return;

  const locator = await findFieldLocator(page, field);
  if (!locator) return;

  const tagName = await locator
    .evaluate((el) => el.tagName.toLowerCase())
    .catch(() => "");

  if (field.type === "boolean") {
    const targetBool = Boolean(field.answer);
    if (tagName === "select") {
      const optionVal = await locator
        .evaluate((el, isTrue) => {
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
        }, targetBool)
        .catch(() => null);
      if (optionVal !== null) {
        await locator.selectOption(optionVal, { timeout: ACTION_TIMEOUT_MS });
      } else {
        await locator
          .selectOption({ label: targetBool ? "Yes" : "No" })
          .catch(() => undefined);
      }
      return;
    }

    const inputType = await locator.getAttribute("type").catch(() => "");
    if (inputType === "checkbox") {
      await locator.setChecked(targetBool, { timeout: ACTION_TIMEOUT_MS });
      return;
    }

    if (inputType === "radio") {
      const radioLabel = targetBool ? /yes|true/i : /no|false/i;
      const groupRadio = page
        .locator(`[name="${escapeAttrValue(field.name)}"]`)
        .filter({ hasText: radioLabel })
        .first();
      if ((await groupRadio.count()) > 0) {
        await groupRadio.check({ timeout: ACTION_TIMEOUT_MS });
      }
      return;
    }
  }

  if (field.type === "select" && typeof field.answer === "string") {
    if (tagName === "select") {
      await locator
        .selectOption(field.answer, { timeout: ACTION_TIMEOUT_MS })
        .catch(async () => {
          const optLabel =
            field.options?.find((o) => o.value === field.answer)?.label ??
            String(field.answer);
          await locator
            .selectOption({ label: optLabel }, { timeout: ACTION_TIMEOUT_MS })
            .catch(() => undefined);
        });
      return;
    }

    const inputType = await locator.getAttribute("type").catch(() => "");
    if (inputType === "radio") {
      const radioOption = page
        .locator(
          `[name="${escapeAttrValue(field.name)}"][value="${escapeAttrValue(field.answer)}"]`,
        )
        .first();
      if ((await radioOption.count()) > 0) {
        await radioOption.check({ timeout: ACTION_TIMEOUT_MS });
      }
      return;
    }

    await locator.fill(field.answer, { timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
    return;
  }

  if (field.type === "multiselect" && Array.isArray(field.answer)) {
    if (tagName === "select") {
      await locator.selectOption(field.answer, { timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
      return;
    }
    for (const val of field.answer) {
      const checkbox = page
        .locator(
          `[name="${escapeAttrValue(field.name)}"][value="${escapeAttrValue(val)}"]`,
        )
        .first();
      if ((await checkbox.count()) > 0) {
        await checkbox.check({ timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
      }
    }
    return;
  }

  if (typeof field.answer === "string" && field.answer.trim()) {
    await locator.fill(field.answer, { timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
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

  try {
    await onStep?.({
      key: "kernel_connect",
      label: "Provisioning Kernel cloud browser",
      status: "running",
    });

    const kernelBrowser = await kernel.browsers.create({
      headless: true,
      captcha_solver: { enabled: false },
      timeout_seconds: 120,
    });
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

    if (await detectCaptchaGate(page)) {
      return {
        status: "blocked",
        reason: "CAPTCHA verification is required by this employer's form.",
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

    await onStep?.({
      key: "submit_form",
      label: "Submitting application",
      status: "running",
    });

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
        .waitForLoadState("networkidle", { timeout: 12_000 })
        .catch(() => undefined),
      submitButton.click({ timeout: ACTION_TIMEOUT_MS }),
    ]);

    await page.waitForTimeout(1_500);

    if (await detectCaptchaGate(page)) {
      return {
        status: "blocked",
        reason:
          "CAPTCHA verification was triggered on submit. Please complete the application manually.",
      };
    }

    const postSubmitText = await page
      .locator("body")
      .innerText()
      .catch(() => "");
    const postSubmitUrl = page.url();

    if (
      /\/(confirmation|thank|submitted)/i.test(postSubmitUrl) ||
      /thank you for applying|application has been submitted|we(?:'ve| have) received your application|your application was sent|application submitted/i.test(
        postSubmitText,
      )
    ) {
      return {
        status: "submitted",
        confirmationText: "Employer ATS confirmed receipt of your application.",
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
    return {
      status: "failed",
      reason:
        error instanceof Error
          ? error.message
          : "Unexpected error during cloud browser submission.",
    };
  } finally {
    await browser?.close().catch(() => undefined);
    if (sessionId) {
      await kernel.browsers.deleteByID(sessionId).catch((cleanupError) => {
        console.error(
          `[Agent Submit] Failed to delete Kernel browser ${sessionId}:`,
          cleanupError,
        );
      });
    }
  }
}
