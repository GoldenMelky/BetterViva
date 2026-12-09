import { useState, type FormEvent } from "react";
import { cn } from "@/lib/utils";

interface LoginScreenProps {
  onSubmit: (
    username: string,
    password: string,
    remember: boolean,
  ) => Promise<void>;
  loading: boolean;
  error: string | null;
}

const inputClass =
  "h-12 w-full rounded-[14px] border border-white/15 bg-black/25 px-4 text-[0.95rem] text-white outline-none transition-colors duration-200 placeholder:text-white/35 focus:border-white/60 disabled:opacity-60";

export function LoginScreen({ onSubmit, loading, error }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  const canSubmit = !loading && username.trim().length > 0 && password.length > 0;

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSubmit) return;
    void onSubmit(username.trim(), password, remember);
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-[var(--bv-bg)] px-4 py-10 text-[var(--bv-tx)]">
      <div className="w-full max-w-[420px]">
        <div className="mb-7 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-[12px] bg-[radial-gradient(115%_160%_at_0%_0%,#ff5547_0%,#cf2920_48%,#86130d_100%)]">
            <span
              className="text-[1.1rem] leading-none font-extrabold tracking-[-0.05em] text-white"
              style={{ fontFamily: "var(--font-display)" }}
            >
              BV
            </span>
          </div>
          <span
            className="text-[1.7rem] leading-none font-bold tracking-[-0.035em] text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            BetterViva
          </span>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-[26px] border border-white/15 bg-white/[0.04] p-6 backdrop-blur-xl md:p-8"
        >
          <h1
            className="font-semibold tracking-tight"
            style={{ margin: 0, fontSize: "1.35rem", lineHeight: 1.25, color: "#fff" }}
          >
            Accedi con ClasseViva
          </h1>
          <p className="mt-1.5 text-[0.9rem] text-white/60">
            Usa le stesse credenziali del registro elettronico.
          </p>

          <div className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="bv-username"
                className="text-[0.82rem] font-medium text-white/70"
              >
                Email o codice utente
              </label>
              <input
                id="bv-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Email o codice, es. S1234567X"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
                className={inputClass}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bv-password"
                className="text-[0.82rem] font-medium text-white/70"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="bv-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                  className={cn(inputClass, "pr-24")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-[10px] px-3 py-1.5 text-[0.8rem] font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white/60"
                >
                  {showPassword ? "Nascondi" : "Mostra"}
                </button>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-[0.88rem] text-white/80">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={loading}
                className="h-4 w-4 accent-[#cf2920]"
              />
              Resta connesso per 30 giorni
            </label>
          </div>

          {error && (
            <p
              role="alert"
              className="mt-5 rounded-[12px] border border-[#ff5547]/40 bg-[#cf2920]/15 px-3.5 py-2.5 text-[0.88rem] text-white"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="mt-6 h-12 w-full rounded-[14px] bg-[radial-gradient(115%_160%_at_0%_0%,#ff5547_0%,#cf2920_48%,#86130d_100%)] text-[0.98rem] font-semibold text-white transition-all duration-200 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100"
          >
            {loading ? "Accesso in corso…" : "Accedi"}
          </button>
        </form>

        <p className="mt-5 px-2 text-center text-[0.8rem] leading-relaxed text-white/45">
          Le credenziali restano in un cookie cifrato e protetto, e vengono usate
          solo per collegarsi a ClasseViva.
        </p>
      </div>
    </div>
  );
}

export default LoginScreen;