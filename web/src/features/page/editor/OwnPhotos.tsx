/**
 * OwnPhotos: the owner's own pictures for the Photos section of the page.
 *
 *   [ photo ×] [ photo ×] [ photo ×]
 *   [ Add a photo ]                                   3 of 12
 *
 * A photo is added from the device and shows on the page at once, before the
 * photos on the business's Google listing. It is saved as it is added; there
 * is nothing to save afterwards.
 */
import { useRef } from "react";
import { X } from "lucide-react";

import { RefusedError } from "@/lib/api/admin-v2";
import { useAddOwnPhoto, useOwnPhotos, useRemoveOwnPhoto } from "@/lib/queries/admin";

import { Btn, IconBtn } from "./controls";

export default function OwnPhotos({ tenantId }: { tenantId: string }) {
  const photosQ = useOwnPhotos(tenantId);
  const add = useAddOwnPhoto(tenantId);
  const remove = useRemoveOwnPhoto(tenantId);
  const input = useRef<HTMLInputElement>(null);
  const photos = photosQ.data?.photos ?? [];
  const max = photosQ.data?.max ?? 12;
  const failed = add.error ?? remove.error;
  const why = failed instanceof RefusedError && failed.detail;

  return (
    <div className="flex flex-col gap-3">
      {photos.length > 0 && (
        <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
          {photos.map((p, i) => (
            <li key={p.name} className="relative">
              <img src={p.url} alt={`Your photo ${i + 1}`} className="h-24 w-full rounded-[10px] bg-bp-fill object-cover" />
              <IconBtn
                label={`Remove your photo ${i + 1}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(p.name)}
                className="absolute top-1 right-1 size-8 rounded-full bg-white/90 text-bp-ink"
              >
                <X className="size-4" aria-hidden />
              </IconBtn>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-3">
        <Btn disabled={add.isPending || photos.length >= max} onClick={() => input.current?.click()}>
          {add.isPending ? "Adding" : "Add a photo"}
        </Btn>
        <span className="text-[13px] leading-[18px] text-bp-ink-2">{photos.length} of {max}</span>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          aria-label="Choose a photo to add"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared, so choosing the same file again is noticed.
            e.target.value = "";
            if (file) add.mutate(file);
          }}
        />
      </div>
      {failed && (
        <p role="alert" className="m-0 text-[14px] leading-5">
          {why || "That did not save. Check your connection and try again."}
        </p>
      )}
      <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
        Your own photos show first. After them come the photos on your Google Maps listing, which you
        add or change there.
      </p>
    </div>
  );
}
