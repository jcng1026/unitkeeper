# US-05 Choose my language: your story

> **Paused, 2026-11-22.** Because of a deadline, Claude implemented US-05 (pull request "feat: choose and
> remember my language (US-05)"), and this exercise waits until the project is done. To do it yourself later,
> start a practice branch from the commit that has only the tests and this guide, then follow the guide as written:
>
> ```powershell
> git switch -c practice/us-05 1877e5d
> ```
>
> Compare with Claude's version afterwards: `git diff 1877e5d main -- apps packages`.

| Field | Value |
|---|---|
| Story | US-05 Choose my language (FR-AUTH-014, NFR-LOC-001 to -003) |
| Who writes the code | **You.** Claude wrote the failing tests and this guide, and reviews your pull request |
| Branch | `feat/us-05-language` (already created, with the tests on it) |
| Size | About 60–90 lines across 7 files. A good first full-stack feature: one table column, one endpoint, one component |

> **What a full-stack developer does here:** takes one small feature through every layer: a shared
> validation rule, an API endpoint with security and an audit entry, a client call, and a piece of UI. The
> tests already describe "done", so you work until they turn green (test-driven development), then check by
> hand that it feels right.

## 1. What "done" means

1. The 9 new tests pass:
   - `apps/api/src/modules/auth/me.int.test.ts` (5 tests: the API);
   - `apps/web/src/routes/Language.test.tsx` (4 tests: the screens).
2. `npm run check` passes: all the old tests still pass, plus lint, formatting and types.
3. You tried it by hand (step 9), and updated the dev guide's hand-test rows.
4. You opened a pull request, and Claude reviewed it.

**Don't change the tests to make them pass.** If you think a test is wrong, say so: that's a review
conversation, and sometimes the test *is* wrong.

## 2. Run the tests

Docker must be running (§2 of the [dev guide](../ops/dev-guide.md)). From `C:\dev\unitkeeper`:

```powershell
npx vitest run src/modules/auth/me.int.test.ts --root apps/api
```

```powershell
npx vitest run src/routes/Language.test.tsx --root apps/web
```

Add `--watch` to either and it reruns every time you save a file. Right now all 9 fail. That's the starting point.

## 3. The plan (one layer at a time)

| Step | File | What |
|---|---|---|
| 1 | `packages/shared/src/schemas/auth.ts` | The validation rule for the request body |
| 2 | `apps/api/src/modules/auth/routes.ts` | `PATCH /api/v1/me` |
| 3 | `apps/web/src/api/auth.ts` | `authApi.updateMe(language)` |
| 4 | `apps/web/src/App.tsx` | Apply the saved language after `/me` loads |
| 5 | `apps/web/src/components/LanguageSwitch.tsx` (new) | The EN / 中文 switch as one reusable component |
| 6 | `AuthShell.tsx`, `AppShell.tsx`, `routes/More.tsx` | Use the switch in all three places |
| 7 | `apps/web/src/styles/app.css` | Small spacing tweak for the sidebar |

Do steps 1–2 first and get the **API tests green** before touching the web app.

### Step 1: the validation rule

Next to `PasswordResetConfirm`, add a schema called `ProfileUpdate` for a body like `{ "language": "zh-CN" }`.
The only allowed values are `"en"` and `"zh-CN"`.

- Look at how `Role` is built in `schemas/users.ts`: an enum is the right tool.
- One test sends `{ "language": "en", "role": "admin" }` and expects **400**. A normal `z.object` silently
  ignores unknown fields; look up `z.strictObject` in Zod 4.
  **Why it matters:** this is *mass assignment*. If an endpoint copies whatever fields arrive into the
  database, an Agent could send `role: "admin"` and promote themselves.

### Step 2: `PATCH /api/v1/me`

Put it right next to the existing `app.get("/api/v1/me", …)`. You need:

1. **Who may call it:** `{ preHandler: deps.requireUser }`, the same as `GET /me`. That one line gives you
   "signed in", "session not expired" and "CSRF header present" (two of the tests).
2. **Read the body:** `ProfileUpdate.parse(request.body)`. A bad body throws, and the app's error handler turns
   it into `400 VALIDATION_FAILED` with the field names. You write nothing for that.
3. **Who is it:** `request.auth` (set by `requireUser`). It also holds their *current* language, which is the
   "from" for the audit entry.
4. **Save it and audit it, in one transaction:** update `users.language` for `request.auth.id`, and write an
   audit entry with `action: "user.language_changed"`, `userId` and `entityId` = the user's id,
   `entityType: "user"`, `details: { from, to }`.
   For a working example of "change + audit in one transaction", see `changeRole` in
   `apps/api/src/modules/users/admin.ts`.
5. **Answer:** `{ user: { id, email, displayName, role, language } }`: the same shape as `GET /me`'s `user`.

Run the API tests. When all 5 pass, the second test also proves something you didn't write: the password-reset
email arrives in Chinese, because the email code already reads `users.language`.

### Step 3: the client call

In `authApi` add `updateMe(language)`, which sends `PATCH /me` with `{ language }`. Look at `confirmReset` for
the pattern. The `api()` helper adds the CSRF header for you.

### Step 4: apply the saved language when the user is known

In `SignedIn` (`App.tsx`), once `useMe()` has the user, switch the interface to `me.data.language`:
`i18n.changeLanguage(…)` and `document.documentElement.lang = …`. This is what makes the choice survive a
reload.

- Do it in a `useEffect` that depends on the language, not directly in the render. Changing language makes
  React render again, and doing that *during* a render is a side effect React warns about.
- Mind the order: hooks (like `useEffect`) must run before the early `return`s in `SignedIn`.

### Step 5: one `LanguageSwitch` component

`AuthShell.tsx` already contains the EN / 中文 buttons. Move them into
`components/LanguageSwitch.tsx`, unchanged:
- `role="group"` with `aria-label={t("language")}`;
- one button per language, with `aria-pressed` showing which is on.

Then add one optional prop, `onChange?: (language) => void`, called after switching. The sign-in pages don't
pass it (nobody to save it for yet); the signed-in app does.

### Step 6: use it in three places

- `AuthShell`: replace the inline buttons with `<LanguageSwitch />`. The sign-in tests must still pass.
- `AppShell`: in the sidebar footer, with `onChange` calling `authApi.updateMe`.
- `More.tsx`: the same, so phones have it too (the sidebar is hidden on phones).

**Nice to have:** after a successful save, update the cached user (`queryClient.setQueryData(meKey, …)`), so the
app's idea of "my language" matches the server's without another `/me` request.

### Step 7: a little CSS

In the sidebar footer the switch sits above your name. Give it some space (`margin-bottom` or a `gap`). No test
checks this; look at it in the browser.

## 4. If you get stuck

| What you see | Likely cause |
|---|---|
| API test gets **404** | The route isn't registered, or the path differs from `/api/v1/me` |
| Every API test gets **401/403** | You forgot `preHandler: deps.requireUser`, or wrote a new guard |
| Valid `{language: "zh-CN"}` gets **400** | The enum values don't match exactly (`zh-CN`, with a hyphen and capitals) |
| "sneak other fields" test gets **200** | `z.object` instead of `z.strictObject` |
| Audit test: `details` doesn't match | It must be exactly `{ from: "en", to: "zh-CN" }`, no extra keys |
| Web 014.3 still English | The effect doesn't run, or runs before `me.data` exists |
| Web 014.5 loses the typed email | Something re-mounted the page, e.g. a `key` that changes with the language, or navigating |
| *Unable to find role "group"* | The switch's `aria-label` isn't `t("language")`, or it isn't rendered in the sidebar / More page |
| `NFR-LOC-001` key test fails | You added a translation in one language only |

Still stuck after 20 minutes? Ask Claude. Describe what you tried and paste the failing test's output. That's
how you'd ask a teammate too.

## 5. Step 9: try it by hand, then document it

1. Start the app (dev guide §2). Sign in, switch to 中文 in the sidebar: every text changes at once.
2. Reload the page: still Chinese. Sign out and back in: still Chinese.
3. Phone size (F12, Ctrl+Shift+M): the switch is on the *More* page.
4. *Forgot password* for your own email: the email in Mailpit is in Chinese.
5. Update `docs/ops/dev-guide.md` §6.5: the line *"Not yet possible … remembering the chosen language after a
   reload (US-05)"* is now possible. Turn it into hand-test rows like the ones above. (Every story updates the
   guide in its own pull request.)

## 6. What the review will look at

- **Security:** the endpoint only ever changes the caller's *own* language, uses `requireUser` (session +
  CSRF), and rejects unknown fields.
- **Data:** the change and its audit entry are in one transaction: both happen, or neither.
- **UI:** one `LanguageSwitch` used in three places, not three copies; accessible names unchanged.
- **Tests:** none edited, all green, `npm run check` clean.
- **Commit message:** Conventional Commits, e.g. `feat: choose and remember my language (US-05)`.

When you're done, open the pull request (or tell Claude "US-05 is ready for review" and it will open it for you).
