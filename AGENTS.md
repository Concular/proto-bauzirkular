## Next.js version

This prototype is pinned to **Next.js 15.5** (App Router) on purpose: AWS Amplify Hosting supports
Next.js 12–15, not 16. Don't upgrade to 16 until Amplify lists it. Next 15 specifics used here:
`src/middleware.ts` (16 renames it to `proxy.ts`), `params`/`searchParams`/`cookies()` are Promises,
and ESLint loads `eslint-config-next` through `FlatCompat`.
