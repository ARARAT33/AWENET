import React, { useEffect, useState } from "react";
import { CheckSquare, FileText, Plus, Save, Trash2 } from "lucide-react";
import { useAwenet, type ServerTask } from "../../context/AwenetContext";

export function AweworkModule() {
  const { docs, tasks, saveDoc, deleteDoc, saveTask, deleteTask, notify } = useAwenet();
  const [tab, setTab] = useState<"docs" | "tasks">("docs");
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docContent, setDocContent] = useState("");
  const [saving, setSaving] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<ServerTask["priority"]>("Normal");

  useEffect(() => {
    const selected = docs.find(d => d.id === activeDocId);
    if (selected) {
      setDocTitle(selected.title);
      setDocContent(selected.content);
    } else if (!activeDocId && docs.length > 0) {
      setActiveDocId(docs[0].id);
      setDocTitle(docs[0].title);
      setDocContent(docs[0].content);
    }
  }, [activeDocId, docs]);

  const handleNewDoc = async () => {
    const id = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setSaving(true);
    try {
      await saveDoc(id, "Untitled Note", "");
      setActiveDocId(id);
      setDocTitle("Untitled Note");
      setDocContent("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create document.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDoc = async () => {
    if (!activeDocId) return;
    setSaving(true);
    try {
      await saveDoc(activeDocId, docTitle.trim() || "Untitled Note", docContent);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to save document.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDoc = async (id: string) => {
    try {
      await deleteDoc(id);
      if (activeDocId === id) {
        setActiveDocId(null);
        setDocTitle("");
        setDocContent("");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      await saveTask({
        id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: newTaskTitle.trim(),
        description: "",
        status: "todo",
        priority: newTaskPriority
      });
      setNewTaskTitle("");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not create task.");
    }
  };

  const cycleStatus = async (task: ServerTask) => {
    const next: ServerTask["status"] =
      task.status === "todo" ? "in_progress" : task.status === "in_progress" ? "done" : "todo";
    await saveTask({
      id: task.id,
      title: task.title,
      description: task.description,
      status: next,
      priority: task.priority
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F3F7FC]">AWEWORK</h1>
          <p className="mt-1 text-sm text-[#8FA2B7]">
            Persistent documents and tasks synced directly with your SQLite workspace.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-[#223042] bg-[#111924] p-1">
          <button
            type="button"
            onClick={() => setTab("docs")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === "docs" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Documents ({docs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("tasks")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === "tasks" ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8]"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Tasks ({tasks.length})
          </button>
        </div>
      </div>

      {tab === "docs" ? (
        <div className="grid min-h-[480px] gap-4 lg:grid-cols-[260px_1fr]">
          <div className="rounded-xl border border-[#223042] bg-[#111924] p-3 space-y-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleNewDoc()}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#DFC07A] py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
            >
              <Plus className="h-3.5 w-3.5" />
              New Document
            </button>
            <div className="space-y-1">
              {docs.map(doc => (
                <div
                  key={doc.id}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs ${
                    doc.id === activeDocId ? "bg-[#1A2636] text-[#DFC07A]" : "text-[#A7B7C8] hover:bg-[#141E2B]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveDocId(doc.id)}
                    className="min-w-0 flex-1 truncate text-left font-medium"
                  >
                    {doc.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteDoc(doc.id)}
                    aria-label="Delete document"
                    className="text-[#7E92A8] hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {docs.length === 0 && (
                <p className="py-6 text-center text-xs text-[#7E92A8]">No documents yet.</p>
              )}
            </div>
          </div>

          <div className="flex flex-col rounded-xl border border-[#223042] bg-[#111924] p-5 space-y-3">
            {activeDocId ? (
              <>
                <div className="flex items-center gap-3">
                  <input
                    value={docTitle}
                    onChange={e => setDocTitle(e.target.value)}
                    placeholder="Document title"
                    className="flex-1 bg-transparent font-display text-xl font-semibold text-[#F3F7FC] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveDoc()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294] disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? "Saving…" : "Save"}
                  </button>
                </div>
                <textarea
                  value={docContent}
                  onChange={e => setDocContent(e.target.value)}
                  placeholder="Write specifications, architecture notes, or meeting decisions…"
                  className="min-h-[380px] flex-1 resize-none rounded-lg border border-[#1E2C3D] bg-[#0A0F16] p-4 font-mono text-sm leading-relaxed text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
                />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-sm text-[#7E92A8]">
                Create or select a document to start editing.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleAddTask} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#223042] bg-[#111924] p-3">
            <input
              value={newTaskTitle}
              onChange={e => setNewTaskTitle(e.target.value)}
              placeholder="Add a persistent workspace task…"
              className="flex-1 min-w-[220px] rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-sm text-[#ECF1F7] focus:border-[#DFC07A] focus:outline-none"
            />
            <select
              value={newTaskPriority}
              onChange={e => setNewTaskPriority(e.target.value as ServerTask["priority"])}
              className="rounded-lg border border-[#223042] bg-[#0A0F16] px-3 py-2 text-xs text-[#ECF1F7]"
            >
              <option value="Low">Low Priority</option>
              <option value="Normal">Normal</option>
              <option value="High">High Priority</option>
            </select>
            <button
              type="submit"
              className="rounded-lg bg-[#DFC07A] px-4 py-2 text-xs font-semibold text-[#0B1017] hover:bg-[#ECD294]"
            >
              Add Task
            </button>
          </form>

          <div className="grid gap-4 md:grid-cols-3">
            {(["todo", "in_progress", "done"] as const).map(col => {
              const items = tasks.filter(t => t.status === col);
              const title = col === "todo" ? "To Do" : col === "in_progress" ? "In Progress" : "Completed";
              return (
                <div key={col} className="rounded-xl border border-[#223042] bg-[#111924] p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs font-medium text-[#A7B7C8]">
                    <span>{title}</span>
                    <span className="font-mono text-[#7E92A8]">{items.length}</span>
                  </div>
                  <div className="space-y-2">
                    {items.map(task => (
                      <div key={task.id} className="rounded-lg border border-[#1E2C3D] bg-[#0E1520] p-3 space-y-2">
                        <div className="text-sm font-medium text-[#ECF1F7]">{task.title}</div>
                        <div className="flex items-center justify-between text-[11px] text-[#7E92A8]">
                          <span>{task.priority}</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void cycleStatus(task)}
                              className="text-[#DFC07A] hover:underline"
                            >
                              Move →
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteTask(task.id)}
                              className="text-[#7E92A8] hover:text-rose-400"
                              aria-label="Delete task"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {items.length === 0 && (
                      <p className="py-4 text-center text-xs text-[#6B8098]">Empty</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
