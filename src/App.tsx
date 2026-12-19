import { AwenetProvider, useAwenet } from "./context/AwenetContext";
import { AuthGate } from "./components/AuthGate";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { Shell, WEB_MINIMAL_IDS } from "./components/Shell";
import { usePWAInstall } from "./hooks/usePWAInstall";
import { OverviewModule } from "./components/modules/OverviewModule";
import { BrowserModule } from "./components/modules/BrowserModule";
import { MessengerModule } from "./components/modules/MessengerModule";
import { AweworkModule } from "./components/modules/AweworkModule";
import { OnebankModule } from "./components/modules/OnebankModule";
import { AppStoreModule } from "./components/modules/AppStoreModule";
import { MarketplaceModule } from "./components/modules/MarketplaceModule";
import { DeveloperModule } from "./components/modules/DeveloperModule";
import { TwoNodeModule } from "./components/modules/TwoNodeModule";
import { NodesMapModule } from "./components/modules/NodesMapModule";
import { AweIdModule } from "./components/modules/AweIdModule";
import { StorageModule } from "./components/modules/StorageModule";
import { GovernanceModule } from "./components/modules/GovernanceModule";
import { WorksModule } from "./components/modules/WorksModule";
import { CloudModule } from "./components/modules/CloudModule";
import { MeshNetworkModule } from "./components/modules/MeshNetworkModule";

function ActiveView() {
  const { booting, authenticated, activeModule, setActiveModule } = useAwenet();
  const { isStandalone } = usePWAInstall();

  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#0A0F16] text-center">
        <img src="/awenet.svg" alt="AWENET" referrerPolicy="no-referrer" className="h-12 w-12 rounded-xl border border-[#2A3A4F]" />
        <h1 className="font-display text-lg font-semibold text-[#ECF1F7]">Connecting to AWENET backend</h1>
        <p className="text-xs text-[#8FA2B7]">Checking SQLite database &amp; local cryptographic keystore…</p>
      </div>
    );
  }

  if (!authenticated) {
    return <AuthGate />;
  }

  if (!isStandalone && !WEB_MINIMAL_IDS.includes(activeModule)) {
    return (
      <Shell>
        <div className="mx-auto my-12 max-w-md rounded-2xl border border-[#223042] bg-[#111924] p-7 text-center space-y-4">
          <h2 className="font-display text-xl font-bold text-[#F3F7FC]">Available in AWENET App (PWA)</h2>
          <p className="text-xs leading-relaxed text-[#8FA2B7]">
            The web version shows only minimal tools (Browser, Chat &amp; Profile) for everyday users. Install AWENET as an app to unlock the full ecosystem.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <PWAInstallButton label="Install AWENET App" />
            <button
              type="button"
              onClick={() => setActiveModule("browser")}
              className="rounded-full border border-[#2B3C52] bg-[#0D141D] px-4 py-2 text-xs font-medium text-[#ECF1F7]"
            >
              Back to Browser
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  let view;
  switch (activeModule) {
    case "browser":
      view = <BrowserModule />;
      break;
    case "messenger":
      view = <MessengerModule />;
      break;
    case "works":
      view = <WorksModule />;
      break;
    case "cloud":
      view = <CloudModule />;
      break;
    case "meshnet":
      view = <MeshNetworkModule />;
      break;
    case "awework":
      view = <AweworkModule />;
      break;
    case "onebank":
      view = <OnebankModule />;
      break;
    case "appstore":
      view = <AppStoreModule />;
      break;
    case "marketplace":
      view = <MarketplaceModule />;
      break;
    case "developer":
      view = <DeveloperModule />;
      break;
    case "twonode":
      view = <TwoNodeModule />;
      break;
    case "nodesmap":
      view = <NodesMapModule />;
      break;
    case "aweid":
      view = <AweIdModule />;
      break;
    case "storage":
      view = <StorageModule />;
      break;
    case "governance":
      view = <GovernanceModule />;
      break;
    case "overview":
      view = <OverviewModule />;
      break;
    default:
      view = <BrowserModule />;
  }

  return <Shell>{view}</Shell>;
}

export default function App() {
  return (
    <AwenetProvider>
      <ActiveView />
    </AwenetProvider>
  );
}
