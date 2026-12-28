import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { uploadDoc, type UploadedDoc } from "@/lib/api/admin-v2";
import { Ico } from "@/features/map/icons";

import { Next, Refused, Step } from "./parts";

/**
 * A menu or price list for the page to answer from, which can wait. A PDF
 * or a text file; what it says is what the helper that answers questions
 * tells customers.
 */
export function MenuStep({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploaded, setUploaded] = useState<UploadedDoc | null>(null);
  const upload = useMutation({ mutationFn: (file: File) => uploadDoc(tenantId, file), onSuccess: setUploaded });
  return (
    <Step
      title="A menu or price list"
      note="If you add one, your page can answer from it: what you offer, what it costs. A PDF or a text file. You can leave this for later."
    >
      {uploaded ? (
        <p className="card" role="status" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Ico name="check" size={18} sw={2.4} style={{ color: "var(--open)" }} />
          <span><b>{uploaded.name}</b> is added.</span>
        </p>
      ) : (
        <div>
          <button className="btn plain" type="button" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
            {upload.isPending ? "Adding" : "Choose a file"}
          </button>
          <input ref={fileRef} type="file" accept=".pdf,.txt" aria-label="Menu or price list" hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) upload.mutate(f);
            }} />
        </div>
      )}
      {upload.isError && <Refused>That file could not be added. Use a PDF or a text file of a few megabytes at most.</Refused>}
      {/* One button: "Skip for now" next to "Continue without one" would say the same twice. */}
      <Next onNext={onDone} disabled={upload.isPending} label={uploaded ? "Continue" : "Continue without one"} />
    </Step>
  );
}
