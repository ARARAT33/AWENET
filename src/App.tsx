import { AwenetProvider, useAwenet } from "./context/AwenetContext";
import { AuthGate } from "./components/AuthGate";
import { Shell } from "./components/Shell";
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
import { KnowledgeModule } from "./components/modules/KnowledgeModule";
import { SocialModule } from "./components/modules/SocialModule";
import { ComputeJobsModule } from "./components/modules/ComputeJobsModule";
import { ProtocolPortalModule } from "./components/modules/ProtocolPortalModule";
import { SecurityCenterModule } from "./components/modules/SecurityCenterModule";
import { PaymentsModule } from "./components/modules/PaymentsModule";

function ActiveView() {
  const { booting, authenticated, activeModule } = useAwenet();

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
    case "knowledge":
      view = <KnowledgeModule />;
      break;
    case "social":
      view = <SocialModule />;
      break;
    case "compute":
      view = <ComputeJobsModule />;
      break;
    case "protocol":
      view = <ProtocolPortalModule />;
      break;
    case "security":
      view = <SecurityCenterModule />;
      break;
    case "payments":
      view = <PaymentsModule />;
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
