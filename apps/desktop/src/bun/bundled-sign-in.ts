type Credentials = { clientId: string; clientSecret: string }

export function createBundledSignIn(
  signIn: (credentials: Credentials) => Promise<{ error?: string }>,
  credentials: Credentials,
) {
  return () => {
    if (!credentials.clientId || !credentials.clientSecret)
      return Promise.resolve({
        error: "Google sign-in is not configured.",
        errorCode: "notConfigured" as const,
      })
    return signIn(credentials)
  }
}
