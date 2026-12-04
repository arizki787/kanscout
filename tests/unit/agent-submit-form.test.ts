import type { Locator, Page } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import {
  dismissCookieBanner,
  dismissCookieBanners,
  registerCookieBannerHandlers,
} from "@/lib/agent/submit-form";

interface MockButtonSpec {
  selector?: string;
  text: string;
  ariaLabel?: string;
  visible?: boolean;
  hidesBannerOnClick?: boolean;
  onClick?: () => void;
}

function createMockBanner(buttons: MockButtonSpec[], initiallyVisible = true) {
  let bannerVisible = initiallyVisible;

  const waitFor = vi.fn(async () => {
    if (!bannerVisible) return;
    throw new Error("Timeout waiting for hidden state");
  });

  const makeButtonLocator = (matched: MockButtonSpec[]): Locator => {
    const firstBtn = matched[0];
    const single = {
      isVisible: vi.fn(async () => Boolean(firstBtn && (firstBtn.visible ?? true))),
      click: vi.fn(async () => {
        if (!firstBtn) throw new Error("No matching button");
        firstBtn.onClick?.();
        if (firstBtn.hidesBannerOnClick !== false) {
          bannerVisible = false;
        }
      }),
    };

    const chain = {
      ...single,
      first: () => single,
      filter: (opts: { hasText?: RegExp; hasNotText?: RegExp }) => {
        const filtered = matched.filter((btn) => {
          if (opts.hasText && !opts.hasText.test(btn.text)) return false;
          if (opts.hasNotText && opts.hasNotText.test(btn.text)) return false;
          return true;
        });
        return makeButtonLocator(filtered);
      },
    };

    return chain as unknown as Locator;
  };

  const banner = {
    isVisible: vi.fn(async () => bannerVisible),
    waitFor,
    locator: vi.fn((selector: string) => {
      if (selector.includes('button, a[role="button"]')) {
        return makeButtonLocator(buttons);
      }
      if (selector.includes("aria-label*=")) {
        const closeMatches = buttons.filter((btn) =>
          /close|dismiss/i.test(btn.ariaLabel ?? ""),
        );
        return makeButtonLocator(closeMatches);
      }
      const explicitMatches = buttons.filter((btn) => btn.selector === selector);
      return makeButtonLocator(explicitMatches);
    }),
  };

  return {
    banner: banner as unknown as Locator,
    isBannerVisible: () => bannerVisible,
  };
}

describe("cookie consent dismissal helpers", () => {
  it("clicks Workable explicit cookie-consent-accept button and hides the dialog", async () => {
    const clicked: string[] = [];
    const { banner, isBannerVisible } = createMockBanner([
      {
        selector: '[data-ui="cookie-consent-choices"]',
        text: "Cookie settings",
        hidesBannerOnClick: false,
        onClick: () => clicked.push("settings"),
      },
      {
        selector: '[data-ui="cookie-consent-accept"]',
        text: "Accept all",
        onClick: () => clicked.push("accept"),
      },
    ]);

    const dismissed = await dismissCookieBanner(banner);

    expect(dismissed).toBe(true);
    expect(clicked).toEqual(["accept"]);
    expect(isBannerVisible()).toBe(false);
  });

  it("skips Cookie settings button and clicks Accept all via text fallback", async () => {
    const clicked: string[] = [];
    const { banner, isBannerVisible } = createMockBanner([
      {
        text: "Cookie settings",
        hidesBannerOnClick: false,
        onClick: () => clicked.push("settings"),
      },
      {
        text: "Manage preferences",
        hidesBannerOnClick: false,
        onClick: () => clicked.push("preferences"),
      },
      {
        text: "Accept all cookies",
        onClick: () => clicked.push("accept-all"),
      },
    ]);

    const dismissed = await dismissCookieBanner(banner);

    expect(dismissed).toBe(true);
    expect(clicked).toEqual(["accept-all"]);
    expect(isBannerVisible()).toBe(false);
  });

  it("returns false immediately when no cookie banners are visible on the page", async () => {
    const page = {
      locator: vi.fn(() => ({
        count: vi.fn().mockResolvedValue(0),
      })),
    } as unknown as Page;

    await expect(dismissCookieBanners(page)).resolves.toBe(false);
  });

  it("registers a Playwright locator handler that dismisses blocking cookie dialogs", async () => {
    const clicked: string[] = [];
    const { banner, isBannerVisible } = createMockBanner([
      {
        selector: '[data-ui="cookie-consent-accept"]',
        text: "Accept cookies",
        onClick: () => clicked.push("accept"),
      },
    ]);

    const addLocatorHandler = vi.fn<Page["addLocatorHandler"]>(async () => undefined);
    const overlayFirst = {} as Locator;
    const page = {
      locator: vi.fn(() => ({
        first: () => overlayFirst,
      })),
      addLocatorHandler,
    } as unknown as Page;

    await registerCookieBannerHandlers(page);

    expect(addLocatorHandler).toHaveBeenCalledOnce();
    const [registeredLocator, registeredHandler, registeredOptions] =
      addLocatorHandler.mock.calls[0];
    expect(registeredLocator).toBe(overlayFirst);
    expect(registeredOptions).toEqual({ times: 3, noWaitAfter: true });

    await registeredHandler(banner);
    expect(clicked).toEqual(["accept"]);
    expect(isBannerVisible()).toBe(false);
  });
});
