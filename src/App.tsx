import { useCallback, useEffect, useState } from "react";
import {
  getCoreStatus,
  getSetting,
  initializeIdentity,
  isDesktop,
  removeSetting,
  setSetting,
  signIdentityChallenge,
  verifyIdentityProof,
  type CoreStatus,
  type IdentityProof,
} from "./lib/tauri";

type Page =
  | "Գլխավոր"
  | "Browser"
  | "Messenger"
  | "App Store"
  | "ONECOIN"
  | "Ֆայլեր"
  | "P2P ցանց"
  | "Կարգավորումներ"
  | "Կառավարում";

const pages: Page[] = [
  "Գլխավոր",
  "Browser",
  "Messenger",
  "App Store",
  "ONECOIN",
  "Ֆայլեր",
  "P2P ցանց",
  "Կարգավորումներ",
  "Կառավարում",
];

const details: Record<Page, string> = {
  Browser:
    "WebView2-ի վրա հիմնված դիտարկիչի ինտեգրում։ Ներկա տարբերակում հասցեն բացվում է համակարգի դիտարկիչում։",
  Messenger:
    "Իրական P2P հաղորդագրություններ, MLS գաղտնագրում և WebRTC զանգեր դեռ միացված չեն։",
  "App Store":
    "Կատալոգի, ստորագրված փաթեթների, թույլտվությունների և sandbox-ի ինտեգրումը սպասվում է։",
  ONECOIN:
    "Իրական դրամապանակ կամ փոխանցումներ դեռ չկան։ Կեղծ մնացորդ չի ցուցադրվում։",
  Ֆայլեր:
    "SQLite-ը օգտագործվում է տեղային կարգավորումների համար։ Encrypted files և IPFS/Kubo ինտեգրումը դեռ չի իրականացվել։",
  "P2P ցանց":
    "rust-libp2p, DHT, QUIC, relay և AutoNAT կապերը դեռ չեն միացված։",
  Կարգավորումներ:
    "Տեղային կարգավորումները պահպանվում են SQLite-ում։ Identity-ի մասնավոր բանալիները պահվում են առանձին օպերացիոն համակարգի credential store-ում։",
  Կառավարում:
    "Admin գործառույթները կակտիվացվեն միայն RBAC և audit log ներդնելուց հետո։",
  Գլխավոր:
    "Մեկ ծրագիր՝ հաղորդակցություն, ֆայլեր, հավելվածներ և P2P ծառայություններ։",
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shortKey(key: string): string {
  return key.length > 20 ? `${key.slice(0, 10)}…${key.slice(-10)}` : key;
}

export default function App() {
  const [page, setPage] = useState<Page>("Գլխավոր");
  const [status, setStatus] = useState<CoreStatus | null>(null);
  const [url, setUrl] = useState("https://");
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [proof, setProof] = useState<IdentityProof | null>(null);
  const [challenge, setChallenge] = useState("");
  const [verified, setVerified] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const nextStatus = await getCoreStatus();
      setStatus(nextStatus);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (page !== "Կարգավորումներ" || !isDesktop()) {
      return;
    }
    let active = true;
    getSetting("displayName")
      .then((value) => {
        if (active) {
          setDisplayName(value ?? "");
        }
      })
      .catch((cause) => {
        if (active) {
          setError(errorMessage(cause));
        }
      });
    return () => {
      active = false;
    };
  }, [page]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleInitialize() {
    await perform(async () => {
      await initializeIdentity();
    });
  }

  async function handleSign() {
    await perform(async () => {
      const values = window.crypto.getRandomValues(new Uint32Array(4));
      const nextChallenge = Array.from(values).join("-");
      const nextProof = await signIdentityChallenge(nextChallenge);
      setChallenge(nextChallenge);
      setProof(nextProof);
      setVerified(null);
    });
  }

  async function handleVerify() {
    if (!proof || !challenge) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await verifyIdentityProof(
        proof.public_key,
        challenge,
        proof.signature,
      );
      setVerified(result);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings() {
    await perform(async () => {
      await setSetting("displayName", displayName.trim());
    });
  }

  async function handleClearSettings() {
    await perform(async () => {
      await removeSetting("displayName");
      setDisplayName("");
    });
  }

  const identity = status?.identity;
  const storage = status?.storage;
  const coreLabel = status
    ? identity?.initialized && storage?.ready
      ? "core ready"
      : "core degraded"
    : "loading";

  return (
    <div className="layout">
      <aside>
        <div className="brand">
          <b>A</b>
          <span>
            AWENET
            <small>ONE CONNECTED NETWORK</small>
          </span>
        </div>
        <div className="user">
          Տեղային օգտատեր
          <small>
            {identity?.initialized && identity.public_key
              ? `Ed25519 · ${shortKey(identity.public_key)}`
              : "Identity not initialized"}
          </small>
        </div>
        <label>ԱՇԽԱՏԱՏԱՐԱԾՔ</label>
        {pages.map((item) => (
          <button
            className={page === item ? "nav active" : "nav"}
            onClick={() => setPage(item)}
            key={item}
          >
            {item}
          </button>
        ))}
        <footer>
          ● Core: {coreLabel}
          <small>AWENET 0.1.0</small>
        </footer>
      </aside>
      <main>
        <header>
          AWENET　/　{page}<span>HY　·　0.1.0</span>
        </header>
        <section>
          <div className="eyebrow">UNIFIED DIGITAL ECOSYSTEM</div>
          <h1>{page}</h1>
          <p className="sub">{details[page]}</p>
          {error && <p role="alert">{error}</p>}
          {page === "Գլխավոր" ? (
            <>
              <div className="hero">
                <div>
                  <small>BUILDING THE CONNECTED FUTURE</small>
                  <h2>
                    Մեկ ծրագիր։
                    <br />
                    <em>Մեկ միասնական ցանց։</em>
                  </h2>
                  <p>
                    AWENET-ը միավորում է թվային ծառայությունները՝ արդեն
                    գոյություն ունեցող տեխնոլոգիաների հիման վրա.
                  </p>
                </div>
                <div className="symbol">A</div>
              </div>
              <h3>Համակարգի մոդուլներ</h3>
              <div className="cards">
                {[
                  { name: "P2P ցանց", state: "Not connected" },
                  { name: "Messenger", state: "Not implemented" },
                  { name: "ONECOIN", state: "Not implemented" },
                  {
                    name: "Ֆայլեր",
                    state: storage?.ready
                      ? "SQLite settings ready"
                      : "Storage unavailable",
                  },
                ].map((card) => (
                  <button
                    onClick={() => setPage(card.name as Page)}
                    key={card.name}
                  >
                    <b>{card.name}</b>
                    <span>{card.state}</span>
                  </button>
                ))}
              </div>
              <h3>Տեղային identity</h3>
              <div className="panel">
                <div className="badge">
                  {identity?.initialized
                    ? "Ed25519 identity initialized"
                    : "Identity not initialized"}
                </div>
                {identity?.public_key && (
                  <p className="public-key">{identity.public_key}</p>
                )}
                {identity?.error && <p role="alert">{identity.error}</p>}
                <button disabled={busy || !isDesktop()} onClick={handleInitialize}>
                  Ստեղծել տեղային identity
                </button>
                {identity?.initialized && (
                  <>
                    <button disabled={busy || !isDesktop()} onClick={handleSign}>
                      Subագրել պատահական challenge
                    </button>
                    {proof && challenge && (
                      <button disabled={busy || !isDesktop()} onClick={handleVerify}>
                        Ստուգել ստորագրությունը
                      </button>
                    )}
                  </>
                )}
                {challenge && <small>Challenge: {challenge}</small>}
                {proof && <p className="signature">{proof.signature}</p>}
                {verified !== null && (
                  <p role="status">
                    {verified
                      ? "Subագրությունը վավեր է"
                      : "Subագրությունը անվավեր է"}
                  </p>
                )}
                {!isDesktop() && (
                  <small>Desktop app is required for identity operations.</small>
                )}
              </div>
              <h3>Rust Core</h3>
              <div className="status">
                {status ? JSON.stringify(status, null, 2) : "Ստուգվում է…"}
              </div>
            </>
          ) : page === "Browser" ? (
            <div className="panel">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const target = /^https?:\/\//i.test(url)
                    ? url
                    : `https://${url}`;
                  window.open(target, "_blank", "noopener,noreferrer");
                }}
              >
                <input
                  aria-label="URL"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                />
                <button>Բացել արտաքին դիտարկիչում</button>
              </form>
              <p>Ներկա scaffold-ը դեռ ներդրված Browser չէ.</p>
            </div>
          ) : page === "Կարգավորումներ" ? (
            <div className="panel">
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveSettings();
                }}
              >
                <input
                  aria-label="Ցուցադրվող անուն"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Anh"
                />
                <button disabled={busy || !isDesktop()}>Պահել</button>
                <button
                  type="button"
                  disabled={busy || !isDesktop()}
                  onClick={handleClearSettings}
                >
                  Ջնջել
                </button>
              </form>
              <p>
                Settings are stored in the local SQLite database. Private
                identity keys are stored separately in the OS credential store.
              </p>
              {storage?.error && <p role="alert">{storage.error}</p>}
              {!isDesktop() && (
                <small>Desktop app is required for local settings.</small>
              )}
            </div>
          ) : (
            <div className="panel">
              <div className="badge">Մոդուլը դեռ չի իրականացվել</div>
              <p>{details[page]}</p>
              <small>
                Չենք ներկայացնում ցուցադրական տվյալները որպես իրական ծառայություն.
              </small>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
