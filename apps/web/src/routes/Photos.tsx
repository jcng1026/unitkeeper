import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ImagePlus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client.ts";
import {
  type Photo,
  type PhotoSetKind,
  photoSetsKey,
  photoUrl,
  photosApi,
  unitPhotosKey,
  usePhotoSets,
  useUnitPhotos,
} from "../api/photos.ts";
import { FormError } from "../components/AuthShell.tsx";
import { Confirmable } from "../components/Confirmable.tsx";
import { errorMessage } from "../lib/errors.ts";
import { PhotoPrepError, preparePhoto } from "../lib/photos.ts";

const KINDS: PhotoSetKind[] = ["move-in", "move-out"];
const setName = (t: TFunction, kind: PhotoSetKind) => t(kind === "move-in" ? "moveIn" : "moveOut");

/** Why a photo wasn't added, in the user's language. */
function photoError(t: TFunction, err: unknown) {
  if (err instanceof PhotoPrepError) return t(`err_${err.code}`);
  // The API's 415 text is about PDFs; for photos, say which photos it takes.
  if (err instanceof ApiError && err.code === "UNSUPPORTED_MEDIA_TYPE") return t("err_FILE_NOT_IMAGE");
  return errorMessage(t, err);
}

interface Opened {
  title: string;
  photo: Photo;
}

/**
 * US-18 (FR-DOC-011/012): a tenancy's optional move-in and move-out photo sets (BR-10: nothing asks for them).
 * Photos are added several at a time from the phone's camera roll, including iPhone HEIC; a tap opens one to
 * caption ("Kitchen") or remove it. With both sets started, they can be compared side by side by caption.
 */
export function Photos({ tenancyId }: { tenancyId: string }) {
  const { t } = useTranslation();
  const sets = usePhotoSets(tenancyId);
  const [compare, setCompare] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const data = sets.data;
  const both = !!data && data.moveIn.length > 0 && data.moveOut.length > 0;
  const photosOf = (kind: PhotoSetKind) => (kind === "move-in" ? data?.moveIn : data?.moveOut) ?? [];
  const open = (kind: PhotoSetKind) => (photo: Photo) =>
    setOpened({
      photo,
      title: t("photoN", {
        set: setName(t, kind),
        n: photosOf(kind).findIndex((p) => p.id === photo.id) + 1,
      }),
    });
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("photos")}</h3>
        {both && (
          <button
            type="button"
            className="text-link sechead-action"
            aria-pressed={compare}
            onClick={() => setCompare((v) => !v)}
          >
            {compare ? t("showSets") : t("compareByCaption")}
          </button>
        )}
      </div>
      {sets.isPending && <p className="help">{t("loading")}</p>}
      {sets.isError && <FormError>{errorMessage(t, sets.error)}</FormError>}
      {data &&
        (compare && both ? (
          <CompareByCaption moveIn={data.moveIn} moveOut={data.moveOut} onOpen={open} />
        ) : (
          <div className="photo-sets">
            {KINDS.map((kind) => (
              <PhotoGroup
                key={kind}
                title={setName(t, kind)}
                addLabel={t("addPhotosTo", { set: setName(t, kind) })}
                photos={photosOf(kind)}
                max={data.max}
                queryKey={photoSetsKey(tenancyId)}
                add={(photo) => photosApi.add(tenancyId, kind, photo)}
                labelFor={(i) => t("photoN", { set: setName(t, kind), n: i + 1 })}
                onOpen={open(kind)}
              />
            ))}
          </div>
        ))}
      {opened && (
        <PhotoViewer
          queryKey={photoSetsKey(tenancyId)}
          opened={opened}
          onClose={() => setOpened(null)}
          // The photo as saved, so the caption box shows what was kept (trimmed).
          onSaved={(photo) => setOpened((o) => (o ? { ...o, photo } : o))}
        />
      )}
    </section>
  );
}

/**
 * A group of photos (a condition set, or a unit's photos): count, thumbnails, and (unless read-only) adding
 * several at once.
 */
function PhotoGroup(props: {
  title: string;
  addLabel: string;
  photos: Photo[];
  max: number;
  queryKey: readonly unknown[];
  /** Absent: read-only (an Agent looking at unit photos). */
  add?: (photo: Blob) => Promise<unknown>;
  labelFor: (index: number) => string;
  onOpen: (photo: Photo) => void;
  emptyText?: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = props.photos.length >= props.max;
  const addOne = props.add;

  // One photo after another: each is prepared (HEIC → JPEG, shrunk) and sent on its own, so one bad photo
  // doesn't lose the others, and the limit is checked photo by photo.
  const add = async (files: File[]) => {
    setError(null);
    const room = props.max - props.photos.length;
    const chosen = files.slice(0, Math.max(0, room));
    if (chosen.length === 0) {
      setError(t("err_PHOTO_LIMIT"));
      return;
    }
    setProgress({ done: 0, total: chosen.length });
    try {
      for (const [i, file] of chosen.entries()) {
        await addOne!(await preparePhoto(file));
        setProgress({ done: i + 1, total: chosen.length });
      }
      if (files.length > chosen.length) {
        setError(t("photosOverLimit", { count: files.length - chosen.length }));
      }
    } catch (err) {
      setError(photoError(t, err));
    } finally {
      setProgress(null);
      await queryClient.invalidateQueries({ queryKey: props.queryKey });
    }
  };

  return (
    <div className="photo-set">
      <div className="photo-set-head">
        <span className="l1">
          {props.title}
          {addOne && (
            <span className="t3">{` · ${t("photoCount", { n: props.photos.length, max: props.max })}`}</span>
          )}
        </span>
        {addOne && !full && (
          <label className={`text-link ${progress ? "busy" : ""}`}>
            <ImagePlus size={14} strokeWidth={1.5} aria-hidden="true" />
            {progress ? t("addingPhotos", { done: progress.done, total: progress.total }) : props.addLabel}
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
              className="sr-only"
              disabled={!!progress}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = ""; // the same photos can be chosen again after a refusal
                if (files.length > 0) void add(files);
              }}
            />
          </label>
        )}
      </div>
      {error && <FormError>{error}</FormError>}
      {props.photos.length === 0 ? (
        <p className="help">{props.emptyText ?? t("noPhotos")}</p>
      ) : (
        <ul className="photo-grid">
          {props.photos.map((p, i) => (
            <li key={p.id}>
              <Thumb photo={p} label={p.caption ?? props.labelFor(i)} onOpen={props.onOpen} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Thumb({ photo, label, onOpen }: { photo: Photo; label: string; onOpen: (photo: Photo) => void }) {
  return (
    <button type="button" className="photo-thumb" aria-label={label} onClick={() => onOpen(photo)}>
      <img src={photoUrl(photo.fileId, true)} alt="" loading="lazy" />
      {photo.caption && <span className="photo-cap">{photo.caption}</span>}
    </button>
  );
}

/**
 * US-18: "view them side by side by caption". One row per caption, in the order the move-in photos have them
 * (then captions only the move-out set has); photos without a caption last.
 */
function CompareByCaption(props: {
  moveIn: Photo[];
  moveOut: Photo[];
  onOpen: (kind: PhotoSetKind) => (photo: Photo) => void;
}) {
  const { t } = useTranslation();
  const key = (p: Photo) => p.caption?.trim().toLowerCase() ?? "";
  const keys: string[] = [];
  for (const p of [...props.moveIn, ...props.moveOut]) if (!keys.includes(key(p))) keys.push(key(p));
  const rows = [...keys.filter((k) => k !== ""), ...(keys.includes("") ? [""] : [])];
  const column = (kind: PhotoSetKind, photos: Photo[], k: string) => {
    const these = photos.filter((p) => key(p) === k);
    return (
      <div className="compare-cell">
        <span className="compare-label t3">{setName(t, kind)}</span>
        {these.length === 0 ? (
          <span className="help">{t("noPhotoHere")}</span>
        ) : (
          <ul className="photo-grid">
            {these.map((p) => (
              <li key={p.id}>
                <Thumb
                  photo={p}
                  label={`${setName(t, kind)}: ${p.caption ?? t("noCaption")}`}
                  onOpen={props.onOpen(kind)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };
  return (
    <div className="card list">
      {rows.map((k) => {
        const caption = [...props.moveIn, ...props.moveOut].find((p) => key(p) === k)?.caption;
        return (
          <div key={k || "-"} className="row compare-row">
            <h4 className="compare-caption">{caption ?? t("noCaption")}</h4>
            <div className="compare-cols">
              {column("move-in", props.moveIn, k)}
              {column("move-out", props.moveOut, k)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** One photo, large, to caption or remove (or only to look at, read-only). Escape or Close returns. */
function PhotoViewer(props: {
  queryKey: readonly unknown[];
  opened: Opened;
  readOnly?: boolean;
  onClose: () => void;
  onSaved: (photo: Photo) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { photo, title } = props.opened;
  const [caption, setCaption] = useState(photo.caption ?? "");
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  const refresh = () => queryClient.invalidateQueries({ queryKey: props.queryKey });
  const save = useMutation({
    mutationFn: () => photosApi.caption(photo.id, caption.trim() || null),
    onSuccess: async ({ photo: saved }) => {
      props.onSaved(saved);
      setCaption(saved.caption ?? "");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => photosApi.remove(photo.id),
    onSuccess: async () => {
      await refresh();
      close.current();
    },
  });

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    document.addEventListener("keydown", onKey);
    // The page behind doesn't scroll along with the pop-up.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, []);

  const changed = caption.trim() !== (photo.caption ?? "");
  return (
    <div className="modal-backdrop">
      <div
        ref={ref}
        className="modal photo-viewer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="photo-title"
      >
        <div className="modal-head photo-viewer-head">
          <h3 id="photo-title">{title}</h3>
          <button type="button" className="btn secondary small" onClick={props.onClose}>
            {t("close")}
          </button>
        </div>
        <img className="photo-full" src={photoUrl(photo.fileId)} alt={photo.caption ?? title} />
        {props.readOnly ? (
          photo.caption && <p className="l1">{photo.caption}</p>
        ) : (
          <>
            <form
              className="photo-caption-form"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              <label className="field grow">
                <span>
                  {t("caption")}
                  <span className="t3"> · {t("optional")}</span>
                </span>
                <input
                  value={caption}
                  maxLength={100}
                  placeholder={t("captionHint")}
                  onChange={(e) => setCaption(e.target.value)}
                />
              </label>
              <button type="submit" className="btn" disabled={!changed || save.isPending}>
                {save.isPending && <span className="spin" aria-hidden="true" />}
                {t("save")}
              </button>
            </form>
            {save.error && <FormError>{errorMessage(t, save.error)}</FormError>}
            {remove.error && <FormError>{errorMessage(t, remove.error)}</FormError>}
            <Confirmable
              icon={<Trash2 size={20} strokeWidth={1.5} aria-hidden="true" />}
              label={t("removePhoto")}
              help={t("removePhotoHelp")}
              confirmLabel={t("removePhoto")}
              danger
              busy={remove.isPending}
              onConfirm={() => remove.mutate()}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * US-19 (FR-DOC-013): a unit's general photos, for viewings and listings (not the tenancy's condition photos).
 * Admins add, caption and remove them; Agents see those of available units, read-only (FR-ACL-002, CR-006).
 */
export function UnitPhotos({ unitId, canEdit }: { unitId: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const list = useUnitPhotos(unitId);
  const [opened, setOpened] = useState<Opened | null>(null);
  const photos = list.data?.photos ?? [];
  const labelFor = (i: number) => t("unitPhotoN", { n: i + 1 });
  // Agents only see the section when there is something to show.
  if (!canEdit && photos.length === 0) return null;
  return (
    <section className="section">
      <div className="sechead">
        <h3>{t("unitPhotos")}</h3>
      </div>
      {list.isPending && <p className="help">{t("loading")}</p>}
      {list.isError && <FormError>{errorMessage(t, list.error)}</FormError>}
      {list.data && (
        <PhotoGroup
          title={t("unitPhotosForViewings")}
          addLabel={t("addUnitPhotos")}
          photos={photos}
          max={list.data.max}
          queryKey={unitPhotosKey(unitId)}
          add={canEdit ? (photo) => photosApi.addToUnit(unitId, photo) : undefined}
          labelFor={labelFor}
          emptyText={t("noUnitPhotos")}
          onOpen={(photo) =>
            setOpened({ photo, title: labelFor(photos.findIndex((p) => p.id === photo.id)) })
          }
        />
      )}
      {opened && (
        <PhotoViewer
          queryKey={unitPhotosKey(unitId)}
          opened={opened}
          readOnly={!canEdit}
          onClose={() => setOpened(null)}
          onSaved={(photo) => setOpened((o) => (o ? { ...o, photo } : o))}
        />
      )}
    </section>
  );
}
