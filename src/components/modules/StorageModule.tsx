import React, { useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Eye,
  FileEdit,
  FileText,
  Film,
  HardDrive,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload
} from "lucide-react";
import { useAwenet, type ServerFile } from "../../context/AwenetContext";
import { shortId } from "../../core/crypto";
import { classifyMediaFile } from "../../core/visualEffects";
import { MediaEffectsModal } from "../media/MediaEffectsModal";
import { VideoStudioModal } from "../media/VideoStudioModal";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isEditableInAwenet(file: ServerFile): boolean {
  const lower = file.name.toLowerCase();
  if (
    /\.(txt|md|markdown|html|htm|css|js|ts|tsx|json|csv|xml|svg|awedoc|aweslide|awesheet|log|yaml|yml)$/i.test(
      lower
    )
  ) {
    return true;
  }
  return (
    file.mimeType.startsWith("text/") ||
    file.mimeType.includes("json") ||
    file.mimeType.includes("xml") ||
    file.mimeType.includes("csv")
  );
}

export function StorageModule() {
  const {
    files,
    storageServers,
    uploadFiles,
    deleteFile,
    verifyFile,
    replicateFile,
    dropFileServerReplica,
    openFileInEditor,
    downloadFile,
    setActiveModule,
    notify
  } = useAwenet();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [expandedFileId, setExpandedFileId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [replicationTarget, setReplicationTarget] = useState(3);
  const [dragActive, setDragActive] = useState(false);
  const [previewFile, setPreviewFile] = useState<ServerFile | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);

  const maxTarget = Math.max(3, Math.min(8, storageServers.length || 4));

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      f =>
        f.name.toLowerCase().includes(q) ||
        f.cid.toLowerCase().includes(q) ||
        f.mimeType.toLowerCase().includes(q)
    );
  }, [files, searchQuery]);

  const handleUpload = async (list: FileList | null) => {
    if (!list || !list.length) return;
    setUploading(true);
    try {
      const created = await uploadFiles(list, Math.min(replicationTarget, maxTarget));
      if (created.length > 0) setExpandedFileId(created[0].id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleVerify = async (file: ServerFile) => {
    setBusyFileId(file.id);
    try {
      const res = await verifyFile(file.id);
      setExpandedFileId(file.id);
      notify(
        res.valid
          ? `Verified "${file.name}" (${res.healthyServers ?? 1}/${res.totalServers ?? 1} servers healthy).`
          : `Integrity alert on "${file.name}" — click Heal Replicas to restore.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusyFileId(null);
    }
  };

  const handleHeal = async (file: ServerFile, factor?: number) => {
    setBusyFileId(file.id);
    try {
      await replicateFile(file.id, factor);
      setExpandedFileId(file.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Replication heal failed.");
    } finally {
      setBusyFileId(null);
    }
  };

  const handleSimulateOutage = async (fileId: string, serverId: string) => {
    setBusyFileId(fileId);
    try {
      await dropFileServerReplica(fileId, serverId);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not simulate replica removal.");
    } finally {
      setBusyFileId(null);
    }
  };

  const handleOpenEditor = async (file: ServerFile) => {
    setBusyFileId(file.id);
    try {
      await openFileInEditor(file);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not open file in AWENET Editor.");
    } finally {
      setBusyFileId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Primary Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Multi-Server Network Files</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Every file is chunked with SHA-256 verification and stored across multiple independent servers so your data
            stays downloadable even if a server drops offline.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 rounded-lg border border-[#223042] bg-[#111924] px-3 py-2 text-xs text-[#9EB0C3]">
            <span>Replicate to</span>
            <select
              value={replicationTarget}
              onChange={e => setReplicationTarget(Number(e.target.value))}
              aria-label="Replication factor"
              className="bg-transparent font-mono font-semibold text-[#DFC07A] focus:outline-none"
            >
              <option value={2}>2 Servers</option>
              <option value={3}>3 Servers</option>
              <option value={4}>4 Servers</option>
              {maxTarget > 4 && <option value={maxTarget}>{maxTarget} Servers (All)</option>}
            </select>
          </label>
          <button
            type="button"
            onClick={() => setStudioOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#4EC49F]/50 bg-[#111924] px-3.5 py-2 text-xs font-medium text-[#4EC49F] hover:bg-[#16202E] transition-colors whitespace-nowrap shrink-0"
          >
            <Film className="h-3.5 w-3.5" />
            Video FX Studio
          </button>
          <button
            type="button"
            onClick={() => setActiveModule("awework")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-3.5 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5 text-[#DFC07A]" />
            New Doc / Slide
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={e => void handleUpload(e.target.files)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? "Sharding & Replicating…" : "Upload File(s)"}
          </button>
        </div>
      </div>

      {/* Live Storage Server Fleet */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8FA2B7]">
          <span className="font-medium text-[#ECF1F7]">Active Network Storage Servers ({storageServers.length})</span>
          <span className="font-mono tabular-nums">
            {storageServers.reduce((s, srv) => s + srv.totalShards, 0)} shards stored across fleet
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {storageServers.map(srv => (
            <div
              key={srv.serverId}
              className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Server className="h-4 w-4 shrink-0 text-[#DFC07A]" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#F3F7FC]">{srv.label}</div>
                    <div className="truncate font-mono text-[10.5px] text-[#7E92A8]">
                      {srv.serverId} · {srv.region}
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#4EC49F] shrink-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#4EC49F]" />
                  Online
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-[#1E2C3D] pt-2 text-[11px] text-[#8FA2B7] tabular-nums">
                <span>{srv.storedFiles} file(s) · {srv.totalShards} shards</span>
                <span className="font-mono text-[#ECF1F7]">{formatBytes(srv.totalBytes)}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Search + Drag/Drop Upload Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7E92A8]" />
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Filter files by name, CID, or type…"
            className="w-full rounded-lg border border-[#223042] bg-[#111924] py-2 pl-9 pr-3 text-xs text-[#ECF1F7] placeholder:text-[#6B8098] focus:border-[#DFC07A] focus:outline-none"
          />
        </div>
        <div
          onDragOver={e => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={e => {
            e.preventDefault();
            setDragActive(false);
            void handleUpload(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={`cursor-pointer rounded-lg border border-dashed px-4 py-2 text-xs transition-colors ${
            dragActive
              ? "border-[#DFC07A] bg-[#192434] text-[#DFC07A]"
              : "border-[#2A3A4F] bg-[#111924] text-[#8FA2B7] hover:border-[#DFC07A]/60"
          }`}
        >
          Drop files here to shard across {Math.min(replicationTarget, maxTarget)} servers
        </div>
      </div>

      {/* File List / Empty State */}
      {files.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2A3A4F] bg-[#111924]/50 py-16 px-4 text-center">
          <HardDrive className="h-9 w-9 text-[#4B5F77]" />
          <p className="mt-3 text-sm font-semibold text-[#ECF1F7]">No files stored on the network yet</p>
          <p className="mt-1 max-w-md text-xs text-[#8FA2B7]">
            Upload any file to distribute cryptographic shards across multiple servers, or author a Document, Slide Deck, or Spreadsheet in AWENET Office.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload First File
            </button>
            <button
              type="button"
              onClick={() => setActiveModule("awework")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-4 py-2 text-xs font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60"
            >
              <FileText className="h-3.5 w-3.5 text-[#DFC07A]" />
              Open Office &amp; Docs
            </button>
          </div>
        </div>
      ) : filteredFiles.length === 0 ? (
        <div className="rounded-xl border border-[#223042] bg-[#111924] py-10 text-center text-xs text-[#8FA2B7]">
          No files match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredFiles.map(file => {
            const replicas = file.serverReplicas || [];
            const healthyCount = file.healthyServers ?? replicas.filter(r => r.status === "healthy").length;
            const totalCount = file.totalServers ?? replicas.length;
            const needsHeal = totalCount > 0 && healthyCount < totalCount;
            const isExpanded = expandedFileId === file.id;
            const canEdit = isEditableInAwenet(file);
            const mediaKind = classifyMediaFile(file.name, file.mimeType);
            const canPreviewFx = mediaKind !== "other";
            const busy = busyFileId === file.id;

            return (
              <div key={file.id} className="rounded-xl border border-[#223042] bg-[#111924] overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="truncate font-display text-sm font-semibold text-[#F3F7FC]">
                        {file.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          needsHeal ? "text-amber-300" : "text-[#4EC49F]"
                        }`}
                      >
                        {needsHeal ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span className="tabular-nums">
                          {healthyCount}/{totalCount || 1} servers healthy
                        </span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#7E92A8]">
                      <span className="font-mono">{shortId(file.cid, 12, 6)}</span>
                      <span className="font-mono tabular-nums text-[#A7B7C8]">{formatBytes(file.sizeBytes)}</span>
                      <span className="tabular-nums">{file.totalChunks || 1} chunk(s)</span>
                      <span>{new Date(file.createdAt).toLocaleString()}</span>
                    </div>
                    {replicas.length > 0 && (
                      <div className="pt-1 text-[11px] text-[#8FA2B7]">
                        Servers:{" "}
                        {replicas.map((r, i) => (
                          <span key={r.serverId}>
                            {i > 0 && " · "}
                            <span
                              className={
                                r.status === "healthy"
                                  ? "text-[#ECF1F7]"
                                  : "text-amber-300 line-through"
                              }
                            >
                              {r.serverLabel}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canPreviewFx && (
                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#4EC49F]/50 bg-[#16202E] px-3 py-1.5 text-xs font-medium text-[#4EC49F] hover:bg-[#1D2A3C] whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Watch / Effects
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleOpenEditor(file)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFC07A]/45 bg-[#16202E] px-3 py-1.5 text-xs font-medium text-[#DFC07A] hover:bg-[#1D2A3C] disabled:opacity-50 whitespace-nowrap"
                      >
                        <FileEdit className="h-3.5 w-3.5" />
                        Edit in AWENET
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedFileId(isExpanded ? null : file.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#223042] px-3 py-1.5 text-xs font-medium text-[#A7B7C8] hover:border-[#32455D] hover:text-[#ECF1F7]"
                    >
                      <Server className="h-3.5 w-3.5" />
                      {isExpanded ? "Hide Servers" : "Servers"}
                    </button>
                    {needsHeal && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleHeal(file)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#4EC49F] px-3 py-1.5 text-xs font-semibold text-[#081216] hover:opacity-90 disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Heal Replicas
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVerify(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2.5 py-1.5 text-xs text-[#4EC49F] hover:border-[#4EC49F]/50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verify
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadFile(file.id, file.name).catch(e => notify(String(e)))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#223042] px-2.5 py-1.5 text-xs text-[#DFC07A] hover:border-[#DFC07A]/50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void deleteFile(file.id)}
                      aria-label={`Delete ${file.name}`}
                      className="rounded-lg p-1.5 text-[#7E92A8] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Expandable Multi-Server Replica Matrix */}
                {isExpanded && (
                  <div className="border-t border-[#1E2C3D] bg-[#0D141D] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#ECF1F7]">
                        Multi-Server Shard Placement &amp; Failover Controls
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleHeal(file, maxTarget)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3C52] bg-[#111924] px-2.5 py-1 text-[11px] font-medium text-[#ECF1F7] hover:border-[#DFC07A]/60"
                        >
                          <RefreshCw className="h-3 w-3 text-[#4EC49F]" />
                          Replicate to All {maxTarget} Servers
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {replicas.map(rep => (
                        <div
                          key={rep.serverId}
                          className="flex items-start justify-between gap-2 rounded-lg border border-[#223042] bg-[#111924] p-3 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-medium text-[#ECF1F7] truncate">{rep.serverLabel}</div>
                            <div className="font-mono text-[10.5px] text-[#7E92A8]">
                              {rep.serverId} · {rep.region}
                            </div>
                            <div className="text-[11px] text-[#8FA2B7] tabular-nums">
                              {rep.chunkIndices.length} chunk(s) · {formatBytes(rep.totalBytes)}
                            </div>
                            <div
                              className={`text-[11px] font-medium ${
                                rep.status === "healthy" ? "text-[#4EC49F]" : "text-amber-300"
                              }`}
                            >
                              {rep.status === "healthy"
                                ? "SHA-256 Verified"
                                : "Replica Missing (Failover Active)"}
                            </div>
                          </div>
                          {rep.status === "healthy" && healthyCount > 1 && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSimulateOutage(file.id, rep.serverId)}
                              title="Simulate server outage for this replica"
                              className="shrink-0 rounded border border-[#2B3C52] px-2 py-1 text-[10.5px] text-[#8FA2B7] hover:border-amber-500/50 hover:text-amber-300"
                            >
                              Drop Replica
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {previewFile && (
        <MediaEffectsModal
          file={previewFile}
          onClose={() => setPreviewFile(null)}
        />
      )}

      {studioOpen && (
        <VideoStudioModal
          replicationTarget={Math.min(replicationTarget, maxTarget)}
          onSavedToFiles={id => {
            if (id) setExpandedFileId(id);
          }}
          onClose={() => setStudioOpen(false)}
        />
      )}
    </div>
  );
}
