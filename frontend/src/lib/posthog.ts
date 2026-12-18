import posthog from 'posthog-js';

let isInitialized = false;

export function initPostHog(): void {
  const apiKey = import.meta.env.VITE_POSTHOG_KEY?.trim();
  if (!apiKey || isInitialized) {
    return;
  }

  const apiHost =
    import.meta.env.VITE_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com';

  posthog.init(apiKey, {
    api_host: apiHost,
    capture_pageview: false,
    person_profiles: 'identified_only',
  });
  isInitialized = true;
}

export function trackPageView(path: string): void {
  if (!isInitialized) return;
  posthog.capture('$pageview', {
    $current_url: window.location.href,
    path,
  });
}

export function identifyUser(userId: string, email?: string): void {
  if (!isInitialized) return;
  posthog.identify(userId, email ? { email } : undefined);
}

export function resetAnalyticsUser(): void {
  if (!isInitialized) return;
  posthog.reset();
}

export function trackEvent(
  eventName: string,
  properties?: Record<string, unknown>,
): void {
  if (!isInitialized) return;
  posthog.capture(eventName, properties);
}
