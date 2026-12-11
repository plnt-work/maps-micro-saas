import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { uploadDoc, type UploadedDoc } from "@/lib/api/admin-v2";
import { Btn } from "@/features/page/editor/controls";

import { Next, Refused, Step } from "./parts";

/**
 * Step 6, which can be skipped: a menu or price list for the page to answer
 * from. A PDF or a text file; what it says is what the agent that answers
 * questions tells customers.
 */
export function MenuStep({
  tenantId,
  onDone,
}: {
  tenantId: string;
  onDone: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploaded, setUploaded] = useState<UploadedDoc | null>(null);
  const upload = useMutation({ mutationFn: (file: File) => uploadDoc(tenantId, file), onSuccess: setUploaded });

  return (
    <Step
      title="A menu or price list"
      note="If you add one, your page can answer from it: what you offer, what it costs. A PDF or a text file. You can leave this for later."
    >
      {uploaded ? (
        <p role="status" className="m-0 rounded-[10px] border border-bp-line bg-white px-3.5 py-3 text-[15px] leading-5">
          <span className="font-medium">{uploaded.name}</span> is added.
        </p>
      ) : (
        <div>
          <Btn disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
            {upload.isPending ? "Adding" : "Choose a file"}
          </Btn>
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.txt"
            aria-label="Menu or price list"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) upload.mutate(f);
            }}
          />
        </div>
      )}
      {upload.isError && <Refused>That file could not be added. Use a PDF or a text file of a few megabytes at most.</Refused>}
      <Next onNext={onDone} disabled={upload.isPending} onSkip={uploaded ? undefined : onDone} label={uploaded ? "Continue" : "Continue without one"} />
    </Step>
  );
}
