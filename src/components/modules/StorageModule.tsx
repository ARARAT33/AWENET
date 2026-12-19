import React, { useRef, useState } from "react";
import { Download, HardDrive, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useAwenet } from "../../context/AwenetContext";
import { shortId } from "../../core/crypto";

export function StorageModule() {
  const { files, uploadFiles, deleteFile, verifyFile, downloadFile, notify } = useAwenet();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleUpload = async (list: FileList | null) => {
    if (!list || !list.length) return;
    setUploading(true);
    try {
      await uploadFiles(list);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleVerify = async (id: string, name: string) => {
    try {
      const res = await verifyFile(id);
      notify(
        res.valid
          ? `SHA-256 CID verified for "${name}".`
          : `Integrity mismatch detected for "${name}"!`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Verification failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">Distributed File Vault</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Files are written to confined disk storage with SHA-256 content addressing (CID), path traversal protection,
            and a 10 MB per-file limit.
          </p>
        </div>
        <div>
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
            className="inline-flex items-center gap-2 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60"
          >
            <Upload className="h-3.5 w-3.5" />
            {uploading ? "Uploading…" : "Upload File(s)"}
          </button>
        </div>
      </div>

      {files.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2A3A4F] bg-[#111924]/50 py-16 text-center">
          <HardDrive className="h-8 w-8 text-[#4B5F77]" />
          <p className="mt-3 text-sm font-medium text-[#ECF1F7]">Vault is empty</p>
          <p className="mt-1 text-xs text-[#8FA2B7]">
            Upload files to store them on the server filesystem with verified SHA-256 digests.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-[#223042] bg-[#111924] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1E2C3D] text-[#7E92A8]">
              <tr>
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">SHA-256 CID</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium">Uploaded</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2C3D]">
              {files.map(f => (
                <tr key={f.id}>
                  <td className="px-5 py-3.5 font-medium text-[#ECF1F7]">{f.name}</td>
                  <td className="px-4 py-3.5 font-mono text-[#7E92A8]">{shortId(f.cid, 10, 6)}</td>
                  <td className="px-4 py-3.5 font-mono tabular-nums text-[#A7B7C8]">
                    {f.sizeBytes < 1024 ? `${f.sizeBytes} B` : `${(f.sizeBytes / 1024).toFixed(1)} KB`}
                  </td>
                  <td className="px-4 py-3.5 text-[#7E92A8]">{new Date(f.createdAt).toLocaleString()}</td>
                  <td className="px-5 py-3.5 text-right space-x-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void handleVerify(f.id, f.name)}
                      className="inline-flex items-center gap-1 text-[#4EC49F] hover:underline"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" /> Verify
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadFile(f.id, f.name).catch(e => notify(String(e)))}
                      className="inline-flex items-center gap-1 text-[#DFC07A] hover:underline"
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteFile(f.id)}
                      className="inline-flex items-center gap-1 text-[#7E92A8] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
