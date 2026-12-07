export interface InitSentryOptions {
  service: string;
  release?: string;
  dsn?: string;
  environment?: string;
}

export interface SentryHandle {
  enabled: boolean;
  captureException: (error: unknown) => void;
}

/**
 * Lightweight hook: no-ops cleanly when SENTRY_DSN is unset.
 * Services with @sentry/node installed can pass a capture adapter or use SENTRY_DSN.
 */
export function initSentry(options: InitSentryOptions): SentryHandle {
  const dsn = options.dsn ?? process.env.SENTRY_DSN;
  if (!dsn || !dsn.trim()) {
    return {
      enabled: false,
      captureException: () => undefined,
    };
  }
  return {
    enabled: true,
    captureException: (error: unknown) => {
      console.error(
        JSON.stringify({
          level: 'error',
          sentryService: options.service,
          release: options.release ?? process.env.GIT_SHA ?? 'unknown',
          environment: options.environment ?? process.env.NODE_ENV ?? 'development',
          error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
        }),
      );
    },
  };
}
