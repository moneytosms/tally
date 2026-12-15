import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Field, Input, Mark, Notice, focusRing, ScreenSkeleton } from "~/client/components/ui";
import { api } from "~/client/lib/api";
import { qk, useMe, type Me } from "~/client/lib/queries";
import { classifyAuthError, isEmbeddedIosBrowser, plainFailure, type AuthFailure } from "~/client/lib/passkey";
import { emailProblem, newPasswordProblem, passwordErrorKey, signInWithPassword, signUp } from "~/client/lib/authApi";
import { inviteDestination, joinAs, type InviteOutcome } from "./inviteDestination";
import { t } from "~/client/i18n";

type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];
type AuthenticationOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];

/** `getClientCapabilities` is newer than the DOM types here and absent on most
 *  of the browsers this matters for, so it is read defensively. */
type ClientCapabilities = { passkeyPlatformAuthenticator?: boolean };

/** Which screen. "name" is the passkey-enrolment name step - the owner claiming
 *  the instance, or someone who chose a passkey over a password. */
type View = "signin" | "signup" | "name" | "passkey" | "vpa";

const linkClass = `min-h-11 text-[14px] underline decoration-[var(--line-2)] underline-offset-4 ${focusRing}`;

/** In-app WebViews have no WebAuthn and fail SILENTLY. Detect before showing the
 *  passkey step and offer an explicit way out - this is mandatory, not an edge case.
 *
 *  Two signals, per docs/research/passkeys.md §6. `isUVPAA()` alone is wrong in
 *  both directions: it went false on iOS 26.2 for every WKWebView-backed browser
 *  (Chrome, Firefox and Edge on iOS), and it says nothing about a device that has
 *  no local authenticator but can still use a phone over hybrid. So availability
 *  is either signal, not both - a false "unavailable" is a locked door, and the
 *  ceremony's own error handles the case where the optimism was misplaced. */
function usePlatformAuthenticator() {
  const [state, setState] = useState<"checking" | "available" | "unavailable">("checking");
  useEffect(() => {
    const pkc = window.PublicKeyCredential;
    if (typeof pkc !== "function" || typeof pkc.isUserVerifyingPlatformAuthenticatorAvailable !== "function") {
      setState("unavailable");
      return;
    }
    const capabilities = (pkc as unknown as { getClientCapabilities?: () => Promise<ClientCapabilities> })
      .getClientCapabilities;
    Promise.all([
      pkc.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false),
      capabilities ? capabilities.call(pkc).catch(() => null) : Promise.resolve(null),
    ])
      .then(([uvpaa, caps]) => setState(uvpaa || caps?.passkeyPlatformAuthenticator ? "available" : "unavailable"))
      .catch(() => setState("unavailable"));
  }, []);
  return state;
}

/** The way out of an embedded browser: the address, and a way to carry it over.
 *  Shown both when detection catches the WebView up front and when the ceremony
 *  is what caught it - by then the button has already failed once. */
function OpenInBrowser({ title }: { title: string }) {
  return (
    <div>
      <h2 className="serif mb-2 text-[19px]">{title}</h2>
      <p className="mb-3 text-[13px] leading-relaxed" style={{ color: "var(--ink-3)" }}>
        {t("onboarding.noWebauthnBody")}
      </p>
      <p
        className="mb-4 rounded-[6px] border px-3 py-2 text-[13px] break-all"
        style={{ background: "var(--paper-sunk)", borderColor: "var(--line)" }}
      >
        {window.location.href}
      </p>
      <Button variant="ghost" className="w-full" onClick={() => navigator.clipboard?.writeText(window.location.href)}>
        {t("onboarding.copyLink")}
      </Button>
    </div>
  );
}

/** Invites are shared as a full link (`…/welcome?invite=<token>`), so a pasted
 *  link has to work in the same field as a bare token. */
function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  try {
    return new URL(trimmed).searchParams.get("invite") ?? trimmed;
  } catch {
    return trimmed;
  }
}

/** The "or" rule between a primary path and its alternative. */
const Or = () => (
  <div className="my-4 flex items-center gap-3 text-[13px]" style={{ color: "var(--ink-3)" }}>
    <span className="h-px flex-1" style={{ background: "var(--line)" }} />
    {t("onboarding.or")}
    <span className="h-px flex-1" style={{ background: "var(--line)" }} />
  </div>
);

export function Onboarding() {
  const [params] = useSearchParams();
  return <Welcome key={params.toString()} params={params} />;
}

function Welcome({ params }: { params: URLSearchParams }) {
  const me = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const inviteToken = params.has("recovery") ? null : params.get("invite");
  // Recovery re-enrols an account that already exists, so there is no name to
  // ask for - go straight to the passkey step.
  const recoveryToken = params.get("recovery");
  const authenticator = usePlatformAuthenticator();

  // An invite is the only thing that can create an account, so it is the only
  // thing that makes sign-UP the default. Everyone else is a returning user.
  const [view, setView] = useState<View>(recoveryToken ? "passkey" : inviteToken ? "signup" : "signin");
  const [owner, setOwner] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const [vpa, setVpa] = useState("");
  // The URL param is only a prefill - sign-up is reachable without ever
  // following a link, so the code itself has to be a typed, editable field.
  const [inviteCode, setInviteCode] = useState(inviteToken ?? "");
  const [afterVpa, setAfterVpa] = useState("/");
  const [pending, setPending] = useState<{
    token: string;
    addVpa: boolean;
    problem: Extract<InviteOutcome, { problem: string }>["problem"];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);

  // A session with no passkey AND no password is a half-finished enrolment:
  // register/options created the account and signed them in, and the ceremony
  // then failed. A password account with no passkey is COMPLETE - the password
  // is a way back in, which is the whole point of it.
  const complete = !!me.data && (me.data.credentials.length > 0 || me.data.hasPassword);
  const halfEnrolled = !!me.data && !complete;
  useEffect(() => {
    if (halfEnrolled) setView((v) => (v === "passkey" || v === "vpa" ? v : "passkey"));
  }, [halfEnrolled]);

  const finish = async (account: Me, token: string | null, addVpa = false) => {
    let destination = "/";
    if (token !== null) {
      const outcome = await joinAs(token, account.id);
      if ("problem" in outcome) {
        setPending({ token, addVpa, problem: outcome.problem });
        if (outcome.problem === "changed") {
          qc.removeQueries({ predicate: (query) => query.queryKey[0] !== qk.me[0] });
          await qc.resetQueries({ queryKey: qk.me });
        }
        return;
      }
      destination = outcome.destination;
      void qc.invalidateQueries({ queryKey: qk.ledgers });
    }
    if (addVpa) {
      setAfterVpa(destination);
      setView("vpa");
    } else {
      navigate(destination, { replace: true });
    }
  };

  const signedIn = async (account: Me, token: string | null, addVpa = false) => {
    // A pending anonymous /me must not overwrite a successful auth response.
    await qc.cancelQueries({ queryKey: qk.me });
    qc.setQueryData(qk.me, account);
    await finish(account, token, addVpa);
  };

  // Do not consume an invite just because a signed-in visitor opened a URL.
  // Neither the ledger nor its members are public before acceptance.
  if (me.data && complete && view !== "vpa") {
    const account = me.data;
    const token = pending?.token ?? inviteToken;
    if (token === null) return busy ? <ScreenSkeleton /> : <Navigate to="/" replace />;
    const join = async () => {
      setBusy(true);
      try {
        await finish(account, token, pending?.addVpa);
      } finally {
        setBusy(false);
      }
    };
    return (
      <main className="paper-ground h-full overflow-auto">
        <div className="mx-auto flex max-w-[420px] flex-col gap-4 px-5 py-10">
          <Mark size={28} />
          <h1 className="serif text-[26px]">{t("onboarding.inviteTitle")}</h1>
          <div className="border-y border-[var(--line)] py-3 wrap-anywhere">
            <p className="text-[13px] text-[var(--ink-2)]">{t("onboarding.joinAs")}</p>
            <p className="text-[17px] font-medium">{account.displayName}</p>
            {account.email && <p className="text-[14px] text-[var(--ink-2)]">{account.email}</p>}
          </div>
          {pending && <Notice tone="danger">{t(`onboarding.joinProblem.${pending.problem}`)}</Notice>}
          {pending?.problem !== "unavailable" && (
            <Button block isLoading={busy} onClick={join}>
              {t(pending?.problem === "retry" ? "action.retry" : "onboarding.acceptInvite")}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => navigate("/", { replace: true })}>
            {t("onboarding.backToLedgers")}
          </Button>
        </div>
      </main>
    );
  }

  const fail = (e: unknown, ceremony: "register" | "signIn") => setFailure(classifyAuthError(e, ceremony));

  const registerPasskey = async () => {
    setBusy(true);
    setFailure(null);
    // Empty for the owner-bootstrap and recovery paths - neither spends an invite.
    const invite = owner || recoveryToken ? undefined : extractInviteToken(inviteCode) || undefined;
    try {
      if (owner) await api("/api/auth/bootstrap", { method: "POST", body: JSON.stringify({ secret, displayName }) });
      const optionsJSON = await api<RegistrationOptions>("/api/auth/register/options", {
        method: "POST",
        // displayName is ignored by the server on the recovery path - the
        // account already has one - but the schema still requires a string.
        body: JSON.stringify({ displayName: displayName || "-", inviteToken: invite, recoveryToken }),
      });
      const attestation = await startRegistration({ optionsJSON });
      const registered = await api<Me>("/api/auth/register/verify", {
        method: "POST",
        body: JSON.stringify({ displayName, inviteToken: invite, response: attestation }),
      });
      await signedIn(registered, invite ?? null, true);
    } catch (e) {
      fail(e, "register");
      // The account may now exist even though the passkey does not - options
      // creates the user. Refetching is what puts the screen into the
      // half-enrolled state above instead of asking for a name it already has.
      await qc.invalidateQueries({ queryKey: qk.me });
    } finally {
      setBusy(false);
    }
  };

  /** Returning user, passkey. Credentials are discoverable (residentKey:
   *  "required"), so the authenticator picks the account - nothing is typed and
   *  no display name is involved. */
  const signInPasskey = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const optionsJSON = await api<AuthenticationOptions>("/api/auth/login/options", { method: "POST" });
      const assertion = await startAuthentication({ optionsJSON });
      const account = await api<Me>("/api/auth/login/verify", {
        method: "POST",
        body: JSON.stringify({ response: assertion }),
      });
      await signedIn(account, inviteToken);
    } catch (e) {
      fail(e, "signIn");
    } finally {
      setBusy(false);
    }
  };

  /** Returning user, password. Works in an in-app browser, which is exactly why
   *  it is the primary path and is never behind the authenticator check. */
  const onSignIn = async (e: FormEvent) => {
    e.preventDefault();
    const problem = emailProblem(email) ?? (password === "" ? "onboarding.passwordRequired" : null);
    if (problem) return setFailure(plainFailure(problem));

    setBusy(true);
    setFailure(null);
    try {
      const account = await signInWithPassword({ email, password });
      // Never kept around: the value that signed them in is gone the moment it has.
      setPassword("");
      await signedIn(account, inviteToken);
    } catch (err) {
      // 401 says nothing about whether the address exists here - both halves of
      // "wrong email" and "wrong password" collapse into the one sentence.
      setFailure(plainFailure(passwordErrorKey(err, "onboarding.signInFailed")));
    } finally {
      setBusy(false);
    }
  };

  const onSignUp = async (e: FormEvent) => {
    e.preventDefault();
    const invite = extractInviteToken(inviteCode);
    const problem =
      (invite === "" ? "onboarding.inviteRequired" : null) ??
      (displayName.trim() === "" ? "onboarding.nameRequired" : null) ??
      emailProblem(email) ??
      newPasswordProblem(password);
    if (problem) return setFailure(plainFailure(problem));

    setBusy(true);
    setFailure(null);
    try {
      const created = await signUp({ inviteToken: invite, displayName: displayName.trim(), email, password });
      setPassword("");
      // Password signup already consumed the invite. Never POST it twice.
      const { ledgerId, ...account } = created;
      await qc.cancelQueries({ queryKey: qk.me });
      qc.setQueryData(qk.me, account);
      navigate(inviteDestination(ledgerId), { replace: true });
    } catch (err) {
      setFailure(plainFailure(passwordErrorKey(err, "onboarding.signUpFailed")));
    } finally {
      setBusy(false);
    }
  };

  const saveVpa = async (skip: boolean) => {
    setBusy(true);
    try {
      if (!skip && vpa.trim() !== "")
        await api("/api/me", { method: "PATCH", body: JSON.stringify({ vpa: vpa.trim() }) });
      await qc.invalidateQueries({ queryKey: qk.me });
      navigate(afterVpa, { replace: true });
    } catch (e) {
      fail(e, "register");
    } finally {
      setBusy(false);
    }
  };

  const onName = (e: FormEvent) => {
    e.preventDefault();
    // `required` alone leaves the button looking live and doing nothing when the
    // native bubble is suppressed. Say it in the page.
    if (displayName.trim() === "") return setFailure(plainFailure("onboarding.nameRequired"));
    if (owner && secret.trim() === "") return setFailure(plainFailure("onboarding.secretRequired"));
    setFailure(null);
    setView("passkey");
  };

  const go = (next: View) => {
    setFailure(null);
    // Back on sign-in or sign-up means the owner claim is abandoned, so the
    // bootstrap-secret field must not follow a later invite path.
    if (next === "signin" || next === "signup") setOwner(false);
    setView(next);
  };

  // Feature detection cannot see this: an iOS WebView reports a platform
  // authenticator and fails at the sheet. Warn before the tap, don't block it.
  const embedded = typeof navigator !== "undefined" && isEmbeddedIosBrowser(navigator.userAgent);
  // The warning and the escape hatch are about passkeys only. A password sign-in
  // works fine in an in-app browser, so neither may cover the password views.
  const passkeyView = view === "name" || view === "passkey";

  return (
    <div className="paper-ground h-full overflow-auto">
      <div className="relative z-10 mx-auto w-full max-w-[420px] px-5 py-10">
        <div className="mb-1 flex items-center gap-2.5">
          <Mark size={28} />
          <h1 className="serif text-[26px] tracking-[-0.01em]">{t("onboarding.title")}</h1>
        </div>
        <p className="mb-7 text-[13px]" style={{ color: "var(--ink-3)" }}>
          {t(inviteToken ? "onboarding.invitedSubtitle" : "onboarding.subtitle")}
        </p>

        {failure && (
          <div className="mb-4">
            <Notice tone="danger">
              {t(failure.messageKey)}
              {/* The owner is the support desk on a self-hosted instance. Without
                  the error name a report is "it said something went wrong". */}
              {failure.detail && (
                <span className="mt-1 block text-[13px]" style={{ color: "var(--ink-3)" }}>
                  {t("onboarding.errorDetail", { code: failure.detail })}
                </span>
              )}
            </Notice>
          </div>
        )}

        {embedded && passkeyView && authenticator !== "unavailable" && (
          <p
            role="status"
            className="mb-4 rounded-[6px] border px-3 py-2 text-[13px] leading-relaxed"
            style={{ borderColor: "var(--line)", background: "var(--paper-sunk)", color: "var(--ink-3)" }}
          >
            {t("onboarding.inAppWarning")}
          </p>
        )}

        {view === "signin" && (
          // noValidate: the handler reports problems in the page. Left to the
          // native bubble, a suppressed prompt makes the button look broken.
          <form onSubmit={onSignIn} noValidate>
            <Field label={t("onboarding.emailLabel")}>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                inputMode="email"
                autoComplete="email"
                autoFocus
              />
            </Field>
            <Field label={t("onboarding.passwordLabel")}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
            <Button type="submit" className="w-full" isLoading={busy}>
              {t("onboarding.signInWithPassword")}
            </Button>

            <Or />

            <Button variant="ghost" className="w-full" onClick={signInPasskey} disabled={busy}>
              {t("onboarding.signInPasskey")}
            </Button>

            {/* Secondary routes are quiet links under the primary action, not buttons. */}
            <div className="mt-8 border-t pt-5" style={{ borderColor: "var(--line)" }}>
              <p className="text-[13px] leading-relaxed" style={{ color: "var(--ink-3)" }}>
                {t("onboarding.contactAdmin")}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-5">
                <button type="button" className={linkClass} onClick={() => go("signup")}>
                  {t("onboarding.needAccount")}
                </button>
                {!inviteToken && !owner && (
                  <button
                    type="button"
                    className={linkClass}
                    onClick={() => {
                      setOwner(true);
                      go("name");
                    }}
                  >
                    {t("onboarding.iRunThis")}
                  </button>
                )}
                <button
                  type="button"
                  className={linkClass}
                  onClick={() => {
                    navigate("/demo", { replace: true });
                  }}
                >
                  {t("demo.try")}
                </button>
              </div>
              <p className="mt-1 text-[13px]" style={{ color: "var(--ink-3)" }}>
                {t("demo.tryBody")}
              </p>
            </div>
          </form>
        )}

        {view === "signup" && (
          <form onSubmit={onSignUp} noValidate>
            <h2 className="serif mb-2 text-[19px]">{t("onboarding.signUpTitle")}</h2>
            <p className="mb-4 text-[13px] leading-relaxed" style={{ color: "var(--ink-3)" }}>
              {t("onboarding.signUpBody")}
            </p>
            <Field label={t("onboarding.inviteCodeLabel")}>
              <Input value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" autoFocus />
            </Field>
            <Field label={t("profile.displayName")}>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} />
            </Field>
            <Field label={t("onboarding.emailLabel")}>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                inputMode="email"
                autoComplete="email"
              />
            </Field>
            <Field label={t("onboarding.passwordNewLabel")}>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Button type="submit" className="w-full" isLoading={busy}>
              {t("onboarding.createAccount")}
            </Button>

            <Or />

            {/* The name typed above carries over, so this is one tap, not a restart. */}
            <Button variant="ghost" className="w-full" onClick={() => go("name")} disabled={busy}>
              {t("onboarding.passkeyAlternative")}
            </Button>
            <Button variant="ghost" size="sm" className="mt-3 w-full" onClick={() => go("signin")}>
              {t("onboarding.haveAccount")}
            </Button>
          </form>
        )}

        {view === "name" && (
          <form onSubmit={onName} noValidate>
            <Field label={t("profile.displayName")}>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={80} autoFocus />
            </Field>
            {owner && (
              <Field label={t("onboarding.bootstrapSecret")}>
                <Input value={secret} onChange={(e) => setSecret(e.target.value)} type="password" autoComplete="off" />
              </Field>
            )}
            <Button type="submit" className="w-full">
              {t("action.continue")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="mt-3 w-full"
              onClick={() => go(inviteToken ? "signup" : "signin")}
            >
              {t(inviteToken ? "onboarding.passwordAlternative" : "onboarding.haveAccount")}
            </Button>
          </form>
        )}

        {view === "passkey" && authenticator === "checking" && (
          <p className="text-[13px]" style={{ color: "var(--ink-3)" }}>
            {t("onboarding.checking")}
          </p>
        )}

        {view === "passkey" && authenticator === "unavailable" && (
          <OpenInBrowser title={t("onboarding.noWebauthnTitle")} />
        )}

        {view === "passkey" && authenticator === "available" && (
          <div>
            <h2 className="serif mb-2 text-[19px]">{t("onboarding.passkeyTitle")}</h2>
            <p className="mb-4 text-[13px] leading-relaxed" style={{ color: "var(--ink-3)" }}>
              {t("onboarding.passkeyBody")}
            </p>
            <Button className="w-full" onClick={registerPasskey} isLoading={busy}>
              {t("onboarding.createPasskey")}
            </Button>
          </div>
        )}

        {view === "vpa" && (
          <div>
            <h2 className="serif mb-2 text-[19px]">{t("onboarding.vpaTitle")}</h2>
            <p className="mb-4 text-[13px] leading-relaxed" style={{ color: "var(--ink-3)" }}>
              {t("onboarding.vpaBody")}
            </p>
            <Field label={t("profile.vpa")}>
              <Input value={vpa} onChange={(e) => setVpa(e.target.value)} placeholder="name@bank" autoComplete="off" />
            </Field>
            <Button className="w-full" onClick={() => saveVpa(false)} isLoading={busy}>
              {t("action.save")}
            </Button>
            <Button variant="ghost" className="mt-2 w-full" onClick={() => saveVpa(true)} disabled={busy}>
              {t("action.skip")}
            </Button>
          </div>
        )}

        {/* Offered UNDER the action, never instead of it. The error that reaches
            here is the same one a plain cancel raises, so replacing the button
            with a copy-link panel would strand someone who simply tapped no. */}
        {failure?.escapeHatch && passkeyView && authenticator !== "unavailable" && (
          <div className="mt-6 border-t pt-5" style={{ borderColor: "var(--line)" }}>
            <OpenInBrowser title={t("onboarding.noWebauthnTitle")} />
          </div>
        )}
      </div>
    </div>
  );
}
