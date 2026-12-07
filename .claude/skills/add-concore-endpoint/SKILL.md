---
name: add-concore-endpoint
description: Wire a Concular API V2 (Concore) endpoint into this prototype — find the operation, regenerate the SDK if its tag is missing, and expose it as a server-side query (read) or server function (write). Use when a screen needs data or an action from Concore that the prototype doesn't call yet.
---

# Add a Concore endpoint

1. **Find the operation.** Search `src/server/concore/generated/sdk.gen.ts` for the path (e.g. `/api/v2/marketplace/demands`). Found → step 3.
2. **Not generated yet?** Its tag isn't in `concore.config.json`.
   - Run `npm run api:fetch` once with a wrong tag to list every available tag, or ask the user which area they mean.
   - Add the tag to `concore.config.json` → `npm run api:update`. Never edit `generated/` or `openapi/` by hand.
   - Mention in your answer if existing SDK names changed (adding tags can lengthen ambiguous names) and fix the imports.
3. **Read the types** in `src/server/concore/generated/types.gen.ts`: `<Operation>Data` (path/query/body/headers) and `<Operation>Responses`.
4. **Read → query** in `src/server/queries/<area>.ts`:
   - First line `import 'server-only';`
   - `const data = await unwrap('<operation>', <operation>({ path, query }))`.
   - Map to a small plain view-model type (strings/numbers/arrays; no class instances, no raw schema).
   - A 404 that means "not found" → catch `ConcoreError` with `status === 404` and return `null`; the page calls `notFound()`.
   - Template: `src/server/queries/products.ts`.
5. **Write → server function** in `src/server/actions/<area>.ts`:
   - First line `'use server';`
   - Validate the input with zod (`safeParse`); return `{ ok: false, code: 'invalid_input', fieldErrors }` on failure.
   - Call through `unwrap`; `catch (error) { return actionFailure('<name>', error) }`.
   - Return `{ ok: true, data }` with only what the UI needs. Call `revalidatePath()` for pages that show the changed data.
   - If the operation takes an `Idempotency-Key` header, pass one from the client (see `src/components/demands/demand-form.tsx`).
   - Template: `src/server/actions/demands.ts`.
6. **Use it**: query from a Server Component (`page.tsx`); server function from a client component via `useActionState` + `startTransition` (pattern in `demand-form.tsx`).
7. Run `npm run check`.
