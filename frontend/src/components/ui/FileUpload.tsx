/**
 * Componente de upload de arquivo com feedback de status.
 */
import React, { useRef, useState } from "react";

interface FileUploadProps {
  label: string;
  accept?: string;
  templateUrl?: string;
  onUpload: (file: File) => Promise<void>;
  disabled?: boolean;
}

export const FileUpload: React.FC<FileUploadProps> = ({
  label,
  accept = ".csv,.xlsx",
  templateUrl,
  onUpload,
  disabled = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [message, setMessage] = useState<string>("");

  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setState("loading");
    setMessage("");
    try {
      await onUpload(file);
      setState("success");
      setMessage(`${file.name} importado com sucesso.`);
    } catch (err) {
      setState("error");
      setMessage((err as Error).message);
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={disabled || state === "loading"}
          onClick={() => inputRef.current?.click()}
          className="px-4 py-2 rounded-lg text-sm font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          {state === "loading" ? "Importando…" : `↑ ${label}`}
        </button>
        {templateUrl && (
          <a
            href={templateUrl}
            download
            className="px-3 py-2 rounded-lg text-sm font-medium border border-gray-300 text-gray-600 hover:bg-gray-50 transition-colors"
          >
            ↓ Modelo
          </a>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          onChange={handleChange}
          className="hidden"
        />
      </div>
      {message && (
        <p
          className={`text-xs px-3 py-1.5 rounded-lg ${
            state === "success"
              ? "bg-emerald-50 text-emerald-700"
              : state === "error"
              ? "bg-red-50 text-red-700"
              : "bg-gray-50 text-gray-600"
          }`}
        >
          {message}
        </p>
      )}
    </div>
  );
};
