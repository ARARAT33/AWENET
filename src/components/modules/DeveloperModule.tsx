import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Code2,
  Database,
  Edit3,
  FolderGit2,
  GitBranch,
  Globe,
  KeyRound,
  Package,
  Radio,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Workflow,
  Wrench,
  X
} from "lucide-react";
import { useAwenet, type ServerApp, type ServerSite } from "../../context/AwenetContext";
import { apiRequest } from "../../core/api";
import { fileToBase64, shortId } from "../../core/crypto";
import {
  DevApiExplorerPanel,
  DevApiKeysPanel,
  DevFederationPanel,
  DevOverviewPanel,
  DevProjectsPanel,
  DevWorkflowsPanel
} from "../developer/DeveloperExtensions";
import {
  DevBackendServicesPanel,
  DevToolsWorkbenchPanel
} from "../developer/DevBackendAndToolsPanel";
import { DevApiHubPanel } from "../developer/DevApiHubPanel";
import { SurfaceModeSwitch } from "../SurfaceModeSwitch";

const AWENET_TLDS = [
  "awe", "netx", "cloudx", "workx", "mesh", "node", "pub", "devx", "appx",
  "web3x", "storex", "orgx", "edux", "mailx", "box", "one", "air", "zone"
];

const AVAILABLE_PERMISSIONS = ["identity:read", "storage:write", "wallet:request", "messenger:send"];

interface TeamMember {
  aweId: string;
  alias: string;
  role: string;
  joinedAt: number;
}

interface TeamRecord {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  createdAt: number;
  members: TeamMember[];
}

export function DeveloperModule() {
  const {
    sites,
    apps,
    identity,
    directory,
    publishSite,
    deleteSite,
    refreshSites,
    publishApp,
    refreshApps,
    openBrowserTarget,
    notify
  } = useAwenet();
  const [tab, setTab] = useState<"overview" | "hub" | "projects" | "backends" | "tools" | "keys" | "api" | "cicd" | "federation" | "sites" | "apps" | "teams">("overview");

  // Site Dash state (Create + Edit + Bundle Upload)
  const [editingSite, setEditingSite] = useState<string | null>(null);
  const [domain, setDomain] = useState("");
  const [selectedTld, setSelectedTld] = useState("awe");
  const [aweidAuthEnabled, setAweidAuthEnabled] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Utility");
  const [uploadFilesList, setUploadFilesList] = useState<File[]>([]);
  const [publishAsApp, setPublishAsApp] = useState(false);
  const [uploadingBundle, setUploadingBundle] = useState(false);
  const [html, setHtml] = useState(
    "<!doctype html>\n<html><body style='font-family:sans-serif;padding:2rem;background:#fffbf9;color:#231f20'>\n  <h1>Hello from AWENET</h1>\n  <p>Published directly across mesh nodes.</p>\n</body></html>"
  );

  // Apps Dash state (Create + Edit)
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [appName, setAppName] = useState("");
  const [appCat, setAppCat] = useState("Productivity");
  const [appDesc, setAppDesc] = useState("");
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [appPrice, setAppPrice] = useState("0");
  const [launchType, setLaunchType] = useState<"awe" | "external">("awe");
  const [launchTarget, setLaunchTarget] = useState("");
  const [perms, setPerms] = useState<string[]>(["identity:read"]);

  // Teams state
  const [teams, setTeams] = useState<TeamRecord[]>([]);
  const [teamName, setTeamName] = useState("");
  const [teamDesc, setTeamDesc] = useState("");
  const [inviteAweId, setInviteAweId] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "maintainer">("member");

  const mySites = sites.filter(s => s.isMine || identity?.role === "founder");
  const myApps = apps.filter(a => a.authorId === identity?.aweId || identity?.role === "founder");

  const loadTeams = useCallback(async () => {
    try {
      const res = await apiRequest<{ teams: TeamRecord[] }>("GET", "/api/teams");
      setTeams(res.teams);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (tab === "teams") void loadTeams();
  }, [tab, loadTeams]);

  const resetSiteForm = () => {
    setEditingSite(null);
    setDomain("");
    setTitle("");
    setDescription("");
    setCategory("Utility");
  };

  const startEditSite = (s: ServerSite) => {
    setEditingSite(s.domain);
    setDomain(s.domain);
    setTitle(s.title);
    setDescription(s.description);
    setCategory(s.category);
    setHtml(s.html);
  };

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingSite) {
        await apiRequest("PUT", `/api/sites/${encodeURIComponent(editingSite)}`, {
          title: title.trim(),
          description: description.trim(),
          category: category.trim(),
          html
        });
        await refreshSites();
        notify(`Updated ${editingSite}.`);
        resetSiteForm();
        return;
      }

      const rawDomain = domain.trim().toLowerCase();
      // If user uploaded files, publish as distributed chunked bundle across active nodes
      if (uploadFilesList.length > 0) {
        setUploadingBundle(true);
        try {
          const payloadFiles = await Promise.all(
            uploadFilesList.map(async f => ({
              name: f.name,
              mimeType: f.type || "application/octet-stream",
              contentBase64: await fileToBase64(f)
            }))
          );
          const res = await apiRequest<{ domain: string; objects: Array<{ replicaCount: number }> }>(
            "POST",
            "/api/publish/bundle",
            {
              targetType: publishAsApp ? "app" : "site",
              name: rawDomain,
              tld: selectedTld,
              title: title.trim(),
              description: description.trim(),
              category: category.trim(),
              aweidAuthEnabled,
              files: payloadFiles
            }
          );
          await Promise.all([refreshSites(), refreshApps()]);
          setUploadFilesList([]);
          resetSiteForm();
          notify(`Published ${res.domain} across ${res.objects[0]?.replicaCount || 1} replica(s).`);
        } finally {
          setUploadingBundle(false);
        }
        return;
      }

      const targetDomain = rawDomain.includes(".") ? rawDomain : `${rawDomain}.${selectedTld}`;
      const created = await publishSite({ domain: targetDomain, title, description, category, html });
      resetSiteForm();
      notify(`Published ${created.domain}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Site save failed.");
    }
  };

  const resetAppForm = () => {
    setEditingAppId(null);
    setAppName("");
    setAppDesc("");
    setLaunchTarget("");
    setAppVersion("1.0.0");
    setAppPrice("0");
  };

  const startEditApp = (a: ServerApp) => {
    setEditingAppId(a.id);
    setAppName(a.name);
    setAppCat(a.category);
    setAppDesc(a.description);
    setAppVersion(a.version);
    setAppPrice(String(a.priceMinor / 1000));
    setLaunchType(a.launchType);
    setLaunchTarget(a.launchTarget);
  };

  const handleSaveApp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingAppId) {
        await apiRequest("PATCH", `/api/apps/${encodeURIComponent(editingAppId)}`, {
          name: appName.trim(),
          category: appCat.trim(),
          description: appDesc.trim(),
          version: appVersion.trim(),
          price: Math.max(0, Number(appPrice) || 0),
          launchTarget: launchTarget.trim()
        });
        await refreshApps();
        notify(`Updated "${appName.trim()}".`);
        resetAppForm();
      } else {
        await publishApp({
          name: appName.trim(),
          category: appCat.trim(),
          description: appDesc.trim(),
          version: appVersion.trim(),
          price: Math.max(0, Number(appPrice) || 0),
          launchType,
          launchTarget: launchTarget.trim(),
          permissions: perms
        });
        resetAppForm();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "App save failed.");
    }
  };

  const handleDeleteApp = async (id: string) => {
    try {
      await apiRequest("DELETE", `/api/apps/${encodeURIComponent(id)}`);
      await refreshApps();
      if (editingAppId === id) resetAppForm();
      notify("App deleted.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamName.trim()) return;
    try {
      await apiRequest("POST", "/api/teams", { name: teamName.trim(), description: teamDesc.trim() });
      setTeamName("");
      setTeamDesc("");
      await loadTeams();
      notify("Team created.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create team.");
    }
  };

  const handleAddMember = async (teamId: string) => {
    if (!inviteAweId.trim()) return notify("Select or paste a member AWE-ID.");
    try {
      await apiRequest("POST", `/api/teams/${encodeURIComponent(teamId)}/members`, {
        aweId: inviteAweId.trim(),
        role: inviteRole
      });
      setInviteAweId("");
      await loadTeams();
      notify("Team member added.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not add member.");
    }
  };

  const handleDeleteTeam = async (teamId: string) => {
    try {
      await apiRequest("DELETE", `/api/teams/${encodeURIComponent(teamId)}`);
      await loadTeams();
      notify("Team removed.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not delete team.");
    }
  };

  const togglePerm = (p: string) => {
    setPerms(prev => (prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Developer Dash</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Signed webhooks, cross-module bridges, live topology graph, backend services, KV store, tools, and CI/CD.
          </p>
        </div>
        <SurfaceModeSwitch />
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-[#223042] bg-[#111924] p-1">
          {(
            [
              { id: "overview", label: "Overview", icon: Activity },
              { id: "hub", label: "Webhooks & Graph", icon: GitBranch },
              { id: "projects", label: "Projects", icon: FolderGit2 },
              { id: "backends", label: "Backends & KV", icon: Database },
              { id: "tools", label: "Tools & Bindings", icon: Wrench },
              { id: "keys", label: "API Keys", icon: KeyRound },
              { id: "api", label: "OpenAPI & Test", icon: Code2 },
              { id: "cicd", label: "CI/CD", icon: Workflow },
              { id: "federation", label: "Federation", icon: Radio },
              { id: "sites", label: "Sites", icon: Globe },
              { id: "apps", label: "Apps", icon: Package },
              { id: "teams", label: "Teams", icon: Users }
            ] as const
          ).map(t => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  tab === t.id ? "bg-[#182433] text-[#DFC07A]" : "text-[#8FA2B7] hover:text-[#ECF1F7]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
      </div>

      {tab === "overview" && (
        <DevOverviewPanel onNavigateTab={t => setTab(t as typeof tab)} />
      )}
      {tab === "hub" && <DevApiHubPanel />}
      {tab === "projects" && <DevProjectsPanel notify={notify} />}
      {tab === "backends" && <DevBackendServicesPanel />}
      {tab === "tools" && <DevToolsWorkbenchPanel />}
      {tab === "keys" && <DevApiKeysPanel notify={notify} />}
      {tab === "api" && <DevApiExplorerPanel />}
      {tab === "cicd" && <DevWorkflowsPanel />}
      {tab === "federation" && <DevFederationPanel notify={notify} />}

      {tab === "sites" && (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleSaveSite} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4 lg:col-span-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
                <Code2 className="h-4 w-4 text-[#DFC07A]" />
                {editingSite ? `Edit ${editingSite}` : "Publish New .awe Site"}
              </div>
              {editingSite && (
                <button type="button" onClick={resetSiteForm} className="inline-flex items-center gap-1 text-xs text-[#8FA2B7] hover:text-[#ECF1F7]">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                required
                disabled={Boolean(editingSite)}
                value={domain}
                onChange={e => setDomain(e.target.value)}
                placeholder="mysite"
                className="sm:col-span-2 rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7] disabled:opacity-60"
              />
              <select
                disabled={Boolean(editingSite)}
                value={selectedTld}
                onChange={e => setSelectedTld(e.target.value)}
                aria-label="AWENET-only TLD"
                className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#DFC07A] disabled:opacity-60"
              >
                {AWENET_TLDS.map(t => (
                  <option key={t} value={t}>.{t}</option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-[#7E92A8]">
              Only AWENET-native TLDs are allowed. External suffixes like <span className="font-mono">.com</span>, <span className="font-mono">.org</span>, <span className="font-mono">.net</span>, <span className="font-mono">.io</span> are automatically blocked.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Site / App title"
                className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              />
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
              >
                <option>Utility</option>
                <option>Documentation</option>
                <option>Community</option>
                <option>Marketplace</option>
                <option>Media</option>
              </select>
            </div>
            <input
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Short description"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />

            {!editingSite && (
              <div className="rounded-xl border border-dashed border-[#2B3C52] bg-[#0D141D] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[#ECF1F7]">
                    <Upload className="h-3.5 w-3.5 text-[#DFC07A]" />
                    Upload Site / App Files (chunked &amp; replicated across nodes)
                  </span>
                  <label className="cursor-pointer rounded-lg border border-[#2B3C52] bg-[#111924] px-3 py-1 text-[11px] font-medium text-[#DFC07A] hover:border-[#DFC07A]/60">
                    Choose Files
                    <input
                      type="file"
                      multiple
                      accept=".html,.htm,.css,.js,.json,.svg,.png,.jpg,.jpeg,.webp,.txt,.md"
                      className="hidden"
                      onChange={e => setUploadFilesList(Array.from(e.target.files || []))}
                    />
                  </label>
                </div>
                {uploadFilesList.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4EC49F]">
                    <span>{uploadFilesList.length} file(s) ready: {uploadFilesList.map(f => f.name).join(", ")}</span>
                    <button type="button" onClick={() => setUploadFilesList([])} className="text-[#8FA2B7] hover:text-rose-400">
                      Clear
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#9EB0C3]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aweidAuthEnabled}
                      onChange={e => setAweidAuthEnabled(e.target.checked)}
                      className="rounded border-[#2B3C52]"
                    />
                    <ShieldCheck className="h-3.5 w-3.5 text-[#4EC49F]" />
                    Enable Sign in with AWE-ID
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publishAsApp}
                      onChange={e => setPublishAsApp(e.target.checked)}
                      className="rounded border-[#2B3C52]"
                    />
                    Also list in App Store
                  </label>
                </div>
              </div>
            )}

            {uploadFilesList.length === 0 && (
              <textarea
                required
                value={html}
                onChange={e => setHtml(e.target.value)}
                rows={8}
                className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 font-mono text-xs text-[#ECF1F7]"
              />
            )}
            <button
              type="submit"
              disabled={uploadingBundle}
              className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296] disabled:opacity-50"
            >
              {editingSite
                ? "Save Site Changes"
                : uploadingBundle
                  ? "Chunking & Replicating Bundle…"
                  : uploadFilesList.length > 0
                    ? `Publish Bundle to .${selectedTld}`
                    : `Publish to .${selectedTld}`}
            </button>
          </form>

          <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3 lg:col-span-2">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Published Sites ({mySites.length})</h2>
            {mySites.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">You have not published any `.awe` sites yet.</p>
            ) : (
              <div className="space-y-2">
                {mySites.map(s => (
                  <div key={s.domain} className="flex items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3">
                    <button type="button" onClick={() => openBrowserTarget(s.domain)} className="min-w-0 text-left">
                      <div className="font-mono text-xs text-[#DFC07A]">
                        {s.domain}
                        {s.aweidAuthEnabled ? " · AWE-ID" : ""}
                      </div>
                      <div className="truncate text-xs text-[#ECF1F7]">{s.title}</div>
                      <div className="font-mono text-[10px] text-[#7E92A8]">{shortId(s.entryCid || s.cid, 10, 6)}</div>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => startEditSite(s)} className="text-[#8FA2B7] hover:text-[#DFC07A]" aria-label="Edit site">
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => void deleteSite(s.domain)} className="text-[#7E92A8] hover:text-rose-400" aria-label="Delete site">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "apps" && (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleSaveApp} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4 lg:col-span-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#F3F7FC]">
                {editingAppId ? "Edit App Package" : "Publish App Store Package"}
              </h2>
              {editingAppId && (
                <button type="button" onClick={resetAppForm} className="inline-flex items-center gap-1 text-xs text-[#8FA2B7] hover:text-[#ECF1F7]">
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input required value={appName} onChange={e => setAppName(e.target.value)} placeholder="App name" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
              <input required value={appCat} onChange={e => setAppCat(e.target.value)} placeholder="Category" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]" />
            </div>
            <textarea required rows={3} value={appDesc} onChange={e => setAppDesc(e.target.value)} placeholder="What does this app do?" className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]" />
            <div className="grid gap-3 sm:grid-cols-3">
              <input required value={appVersion} onChange={e => setAppVersion(e.target.value)} placeholder="1.0.0" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
              <input type="number" step="0.1" min="0" value={appPrice} onChange={e => setAppPrice(e.target.value)} placeholder="Price (ONE)" className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
              <select value={launchType} disabled={Boolean(editingAppId)} onChange={e => setLaunchType(e.target.value as "awe" | "external")} className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7] disabled:opacity-60">
                <option value="awe">.awe Domain</option>
                <option value="external">External HTTPS URL</option>
              </select>
            </div>
            <input required value={launchTarget} onChange={e => setLaunchTarget(e.target.value)} placeholder={launchType === "awe" ? "myapp.awe" : "https://example.com"} className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 font-mono text-xs text-[#ECF1F7]" />
            {!editingAppId && (
              <div className="space-y-1.5">
                <div className="text-xs text-[#8FA2B7]">Declared Permissions</div>
                <div className="flex flex-wrap gap-2">
                  {AVAILABLE_PERMISSIONS.map(p => (
                    <button key={p} type="button" onClick={() => togglePerm(p)} className={`rounded border px-2.5 py-1 font-mono text-[11px] ${perms.includes(p) ? "border-[#DFC07A] bg-[#1A2636] text-[#DFC07A]" : "border-[#223042] bg-[#0A0F16] text-[#7E92A8]"}`}>
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]">
              {editingAppId ? "Save App Changes" : "Publish App to Catalog"}
            </button>
          </form>

          <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-3 lg:col-span-2">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Your Apps ({myApps.length})</h2>
            {myApps.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">No apps published under your AWE-ID yet.</p>
            ) : (
              <div className="space-y-2">
                {myApps.map(a => (
                  <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#1E2C3D] bg-[#0D141D] p-3 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#ECF1F7]">{a.name}</div>
                      <div className="mt-0.5 text-[#8FA2B7]">
                        v{a.version} · {a.status} · {a.installCount} installs
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button type="button" onClick={() => startEditApp(a)} className="text-[#8FA2B7] hover:text-[#DFC07A]" aria-label="Edit app">
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => void handleDeleteApp(a.id)} className="text-[#7E92A8] hover:text-rose-400" aria-label="Delete app">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "teams" && (
        <div className="grid gap-6 lg:grid-cols-5">
          <form onSubmit={handleCreateTeam} className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4 lg:col-span-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F7FC]">
              <Users className="h-4 w-4 text-[#DFC07A]" />
              Create Team
            </div>
            <input
              required
              value={teamName}
              onChange={e => setTeamName(e.target.value)}
              placeholder="Team name (e.g. Core Builders)"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            />
            <textarea
              rows={3}
              value={teamDesc}
              onChange={e => setTeamDesc(e.target.value)}
              placeholder="Team purpose or project scope…"
              className="w-full rounded-lg border border-[#223042] bg-[#0A0F16] p-3 text-xs text-[#ECF1F7]"
            />
            <button type="submit" className="w-full rounded-lg bg-[#DFC07A] py-2.5 text-xs font-semibold text-[#0B1017] hover:bg-[#EBD296]">
              Create Team
            </button>
          </form>

          <div className="rounded-xl border border-[#223042] bg-[#111924] p-6 space-y-4 lg:col-span-3">
            <h2 className="font-display text-base font-semibold text-[#F3F7FC]">Your Teams ({teams.length})</h2>
            {teams.length === 0 ? (
              <p className="text-xs text-[#7E92A8]">No teams yet. Create one to collaborate on sites and apps.</p>
            ) : (
              <div className="space-y-4">
                {teams.map(t => (
                  <div key={t.id} className="rounded-xl border border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#ECF1F7]">{t.name}</div>
                        {t.description && <p className="text-xs text-[#8FA2B7]">{t.description}</p>}
                      </div>
                      {t.ownerId === identity?.aweId && (
                        <button type="button" onClick={() => void handleDeleteTeam(t.id)} className="text-[#7E92A8] hover:text-rose-400" aria-label="Delete team">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="space-y-1 text-xs">
                      {t.members.map(m => (
                        <div key={m.aweId} className="flex items-center justify-between py-1">
                          <span className="text-[#ECF1F7]">
                            {m.alias} <span className="font-mono text-[11px] text-[#7E92A8]">{shortId(m.aweId, 7, 4)}</span>
                          </span>
                          <span className="capitalize text-[#DFC07A]">{m.role}</span>
                        </div>
                      ))}
                    </div>

                    {t.ownerId === identity?.aweId && (
                      <div className="flex flex-wrap gap-2 border-t border-[#1E2C3D] pt-3">
                        <select
                          value={inviteAweId}
                          onChange={e => setInviteAweId(e.target.value)}
                          className="flex-1 min-w-[140px] rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
                        >
                          <option value="">Select user…</option>
                          {directory.filter(u => !t.members.some(m => m.aweId === u.aweId)).map(u => (
                            <option key={u.aweId} value={u.aweId}>
                              {u.alias} ({shortId(u.aweId, 6, 4)})
                            </option>
                          ))}
                        </select>
                        <select
                          value={inviteRole}
                          onChange={e => setInviteRole(e.target.value as "member" | "maintainer")}
                          className="rounded-lg border border-[#223042] bg-[#0A0F16] px-2.5 py-1.5 text-xs text-[#ECF1F7]"
                        >
                          <option value="member">Member</option>
                          <option value="maintainer">Maintainer</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleAddMember(t.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#DFC07A]/50 bg-[#1A2636] px-3 py-1.5 text-xs font-medium text-[#DFC07A]"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Add
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
