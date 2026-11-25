import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Crop,
  GripVertical,
  ImagePlus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { agreementsApi, agreementsKey, MAX_AGREEMENT_BYTES } from "../api/agreements.ts";
import { FormError } from "../components/AuthShell.tsx";
import { useDialogFocus } from "../components/useDialogFocus.ts";
import { errorMessage } from "../lib/errors.ts";
import { PhotoPrepError, preparePhoto } from "../lib/photos.ts";
import { loadCv } from "../scanner/cv.ts";
import type { Corners, Point } from "../scanner/geometry.ts";
import { FILTERS, type PageFilter, type ScanPage, pagesReducer } from "../scanner/pages.ts";
import { buildPdf } from "../scanner/pdf.ts";
import { PHOTO_PX, makePage, toJpeg } from "../scanner/process.ts";

type Step =
  | { kind: "camera"; replaceId?: string }
  | { kind: "pages" }
  | { kind: "page"; id: string }
  | { kind: "adjust"; id: string };

const hasCamera = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
let counter = 0;
const newPageId = () => `page-${Date.now()}-${++counter}`;

/**
 * US-17 Scan an agreement with my phone (CR-001, FR-DOC-004 to -010, ADR-012). Everything happens on the phone:
 * photograph each page (or choose photos on a computer), let it be straightened, fix the corners or filter where
 * needed, put the pages in order, then one A4 PDF is made here and uploaded as the next agreement version. The
 * pages live only in this screen's memory: leaving it (or finishing) drops them.
 */
export function Scanner() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pages, dispatch] = useReducer(pagesReducer, []);
  const [step, setStep] = useState<Step>(() => (hasCamera() ? { kind: "camera" } : { kind: "pages" }));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cvState, setCvState] = useState<"loading" | "ready" | "failed">("loading");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const back = `/tenancies/${id}`;

  // NFR-PERF-003: OpenCV starts loading as the scanner opens, while the first page is being photographed.
  useEffect(() => {
    let live = true;
    loadCv().then(
      () => live && setCvState("ready"),
      () => live && setCvState("failed"),
    );
    return () => {
      live = false;
    };
  }, []);

  // Page images shown on screen are released once their page is gone (and all of them on leaving).
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(pages.map((p) => p.url));
    for (const url of urls.current) if (!now.has(url)) URL.revokeObjectURL(url);
    urls.current = now;
  }, [pages]);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const page = (pageId: string) => pages.find((p) => p.id === pageId);

  /** FR-DOC-005: photos → straightened pages, one after the other; a retake replaces its page in place. */
  const addPhotos = async (photos: Blob[], replaceId?: string) => {
    setError(null);
    let last: string | undefined;
    try {
      const { cv } = await loadCv();
      for (const [i, photo] of photos.entries()) {
        setBusy(t("straightening", { n: i + 1, total: photos.length }));
        const old = replaceId ? page(replaceId) : undefined;
        const made = await makePage(cv, old?.id ?? newPageId(), photo, { filter: old?.filter ?? "document" });
        dispatch(old ? { type: "replace", id: old.id, page: made } : { type: "add", page: made });
        last = made.id;
      }
    } catch (err) {
      setError(err instanceof PhotoPrepError ? t(`err_${err.code}`) : t("scanFailed"));
    } finally {
      setBusy(null);
    }
    // One new photo: show it at once (FR-DOC-005 "shown flattened"); several: the list.
    setStep(last && photos.length === 1 ? { kind: "page", id: last } : { kind: "pages" });
  };

  /** FR-DOC-006/008: the same photo straightened again with new corners or another filter. */
  const redo = async (target: ScanPage, change: { corners?: Corners; filter?: PageFilter }) => {
    setError(null);
    setBusy(t("straighteningOne"));
    try {
      const made = await makePage((await loadCv()).cv, target.id, target.photo, {
        corners: change.corners ?? target.corners,
        filter: change.filter ?? target.filter,
      });
      // Corners the user placed count as found: no "couldn't find the edges" hint any more.
      dispatch({
        type: "replace",
        id: target.id,
        page: { ...made, detected: target.detected || !!change.corners },
      });
    } catch {
      setError(t("scanFailed"));
    } finally {
      setBusy(null);
    }
  };

  /** FR-DOC-009: one A4 PDF made here, then uploaded as the next version (source "scan"). */
  const finish = async () => {
    setError(null);
    setBusy(t("makingPdf"));
    try {
      const bytes = await buildPdf(
        await Promise.all(pages.map(async (p) => new Uint8Array(await p.result.arrayBuffer()))),
      );
      if (bytes.length > MAX_AGREEMENT_BYTES) {
        setError(t("err_PAYLOAD_TOO_LARGE"));
        return;
      }
      setBusy(t("uploading"));
      const pdf = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
      await agreementsApi.upload(id, pdf, "scan", pages.length);
      await queryClient.invalidateQueries({ queryKey: agreementsKey(id) });
      dispatch({ type: "clear" });
      navigate(back);
    } catch (err) {
      // The pages stay: "Finish" again retries without scanning again (UC-04 7a).
      setError(errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  };

  // FR-DOC-010: photos chosen instead (HEIC included); each is made ready like a camera photo.
  const choose = async (files: File[], replaceId?: string) => {
    setError(null);
    setStep({ kind: "pages" });
    try {
      setBusy(t("preparingPhotos"));
      const photos = [];
      for (const file of replaceId ? files.slice(0, 1) : files) photos.push(await preparePhoto(file));
      await addPhotos(photos, replaceId);
    } catch (err) {
      setBusy(null);
      setError(err instanceof PhotoPrepError ? t(`err_${err.code}`) : t("scanFailed"));
    }
  };

  if (step.kind === "camera") {
    return (
      <CameraView
        onCapture={(photo) => void addPhotos([photo], step.replaceId)}
        onChoose={(files) => void choose(files, step.replaceId)}
        onClose={() => setStep(step.replaceId ? { kind: "page", id: step.replaceId } : { kind: "pages" })}
        busy={busy}
        cvLoading={cvState === "loading"}
        count={pages.length}
      />
    );
  }

  const current = step.kind === "page" || step.kind === "adjust" ? page(step.id) : undefined;
  const index = current ? pages.indexOf(current) : -1;

  return (
    <div className="scanner">
      <div className="pagehead">
        <h2>{t("scanAgreement")}</h2>
        {pages.length > 0 && !confirmLeave ? (
          <button type="button" className="btn secondary small" onClick={() => setConfirmLeave(true)}>
            {t("cancel")}
          </button>
        ) : (
          pages.length === 0 && (
            <Link className="btn secondary small" to={back}>
              {t("cancel")}
            </Link>
          )
        )}
      </div>
      {confirmLeave && (
        <div className="confirm-box">
          <p className="warn-text">{t("discardPages", { count: pages.length })}</p>
          <div className="btns">
            <button type="button" className="btn danger" onClick={() => navigate(back)}>
              {t("discard")}
            </button>
            <button type="button" className="btn secondary" onClick={() => setConfirmLeave(false)}>
              {t("keepScanning")}
            </button>
          </div>
        </div>
      )}
      {cvState === "failed" && <FormError>{t("scannerLoadFailed")}</FormError>}
      {error && <FormError>{error}</FormError>}
      {busy && (
        <p className="scan-busy" role="status">
          <span className="spin" aria-hidden="true" /> {busy}
        </p>
      )}

      {step.kind === "pages" || !current ? (
        <PageList
          pages={pages}
          disabled={!!busy}
          onOpen={(p) => setStep({ kind: "page", id: p.id })}
          onMove={(from, to) => dispatch({ type: "move", from, to })}
          onCamera={hasCamera() ? () => setStep({ kind: "camera" }) : undefined}
          onChoose={(files) => void choose(files)}
          onFinish={() => void finish()}
        />
      ) : step.kind === "adjust" ? (
        <CornerEditor
          page={current}
          onCancel={() => setStep({ kind: "page", id: current.id })}
          onApply={(corners) => {
            setStep({ kind: "page", id: current.id });
            void redo(current, { corners });
          }}
        />
      ) : (
        <PageView
          page={current}
          index={index}
          total={pages.length}
          disabled={!!busy}
          onFilter={(filter) => void redo(current, { filter })}
          onAdjust={() => setStep({ kind: "adjust", id: current.id })}
          onRetake={() => setStep({ kind: "camera", replaceId: current.id })}
          onRetakeFile={(files) => void choose(files, current.id)}
          onDelete={() => {
            dispatch({ type: "remove", id: current.id });
            setStep({ kind: "pages" });
          }}
          onMove={(to) => dispatch({ type: "move", from: index, to })}
          onDone={() => setStep({ kind: "pages" })}
          onAddPage={hasCamera() ? () => setStep({ kind: "camera" }) : undefined}
        />
      )}
    </div>
  );
}

/** FR-DOC-004: the rear camera, full screen. Capture keeps the whole frame; the scanner finds the page in it. */
function CameraView(props: {
  onCapture: (photo: Blob) => void;
  onChoose: (files: File[]) => void;
  onClose: () => void;
  busy: string | null;
  cvLoading: boolean;
  count: number;
}) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // A full-screen pop-up: focus starts inside it (on Close) and stays there; Escape closes it.
  useDialogFocus(dialog, props.onClose);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let live = true;
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } },
        audio: false,
      })
      .then((s) => {
        if (!live) return s.getTracks().forEach((track) => track.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch((err: unknown) => {
        const name = err instanceof DOMException ? err.name : "";
        const missing = name === "NotFoundError" || name === "OverconstrainedError";
        // A camera in use by another app (NotReadableError) is there: say it couldn't start, not that it's missing.
        setProblem(
          t(
            name === "NotAllowedError" || name === "SecurityError"
              ? "cameraDenied"
              : missing
                ? "cameraMissing"
                : "cameraFailed",
          ),
        );
      });
    return () => {
      live = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [t]);

  const capture = useCallback(async () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, PHOTO_PX / Math.max(v.videoWidth, v.videoHeight));
    props.onCapture(
      await toJpeg(v, { width: Math.round(v.videoWidth * scale), height: Math.round(v.videoHeight * scale) }),
    );
  }, [props]);

  return (
    <div ref={dialog} className="scan-camera" role="dialog" aria-modal="true" aria-label={t("scanAgreement")}>
      <div className="scan-camera-bar">
        <button type="button" className="btn secondary small" onClick={props.onClose} aria-label={t("close")}>
          <X size={18} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <span>{props.count > 0 ? t("pagesSoFar", { count: props.count }) : t("photographPage")}</span>
      </div>
      {problem ? (
        <p className="scan-camera-problem">{problem}</p>
      ) : (
        <video ref={video} className="scan-video" autoPlay playsInline muted />
      )}
      <div className="scan-camera-controls">
        <label className="btn secondary small">
          <ImagePlus size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("choosePhotos")}
          <PhotoInput multiple onFiles={props.onChoose} />
        </label>
        <button
          type="button"
          className="shutter"
          aria-label={t("capturePage")}
          disabled={!!problem || !!props.busy}
          onClick={() => void capture()}
        />
        <span className="scan-camera-status" role="status">
          {props.busy ?? (props.cvLoading ? t("scannerLoading") : "")}
        </span>
      </div>
    </div>
  );
}

function PhotoInput({ multiple, onFiles }: { multiple?: boolean; onFiles: (files: File[]) => void }) {
  return (
    <input
      type="file"
      multiple={multiple}
      accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
      className="sr-only"
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}

/**
 * FR-DOC-007: the pages in order. Drag a page by its grip to move it (or use Move earlier/later on the page);
 * tap a page to look at it, change its filter, adjust, retake or delete it.
 */
function PageList(props: {
  pages: ScanPage[];
  disabled: boolean;
  onOpen: (page: ScanPage) => void;
  onMove: (from: number, to: number) => void;
  onCamera?: () => void;
  onChoose: (files: File[]) => void;
  onFinish: () => void;
}) {
  const { t } = useTranslation();
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const overAt = (x: number, y: number) => {
    const item = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-page-index]");
    return item ? Number(item.dataset.pageIndex) : null;
  };
  return (
    <>
      {props.pages.length === 0 ? (
        <p className="help">{props.onCamera ? t("scanEmpty") : t("scanEmptyNoCamera")}</p>
      ) : (
        <ol className="scan-pages">
          {props.pages.map((p, i) => (
            <li
              key={p.id}
              data-page-index={i}
              className={
                drag?.over === i && drag.from !== i ? "drop-here" : drag?.from === i ? "dragging" : ""
              }
            >
              <button type="button" className="scan-thumb" onClick={() => props.onOpen(p)}>
                <img src={p.url} alt="" />
                <span className="scan-thumb-n" aria-hidden="true">
                  {i + 1}
                </span>
                {!p.detected && <span className="scan-thumb-flag">{t("checkCorners")}</span>}
                <span className="sr-only">{t("pageN", { n: i + 1 })}</span>
              </button>
              <span
                role="button"
                tabIndex={0}
                className="scan-grip"
                aria-label={t("dragPage", { n: i + 1 })}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ from: i, over: i });
                }}
                onPointerMove={(e) => {
                  if (!drag) return;
                  const over = overAt(e.clientX, e.clientY);
                  if (over !== null && over !== drag.over) setDrag({ ...drag, over });
                }}
                onPointerUp={() => {
                  if (drag) props.onMove(drag.from, drag.over);
                  setDrag(null);
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
                  if (step) {
                    e.preventDefault();
                    props.onMove(i, i + step);
                  }
                }}
              >
                <GripVertical size={16} strokeWidth={1.5} aria-hidden="true" />
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="btns scan-actions">
        {props.onCamera && (
          <button type="button" className="btn secondary" disabled={props.disabled} onClick={props.onCamera}>
            <Camera size={16} strokeWidth={1.5} aria-hidden="true" />
            {props.pages.length > 0 ? t("addPage") : t("openCamera")}
          </button>
        )}
        <label className={`btn secondary ${props.disabled ? "disabled" : ""}`}>
          <ImagePlus size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("choosePhotos")}
          <PhotoInput multiple onFiles={props.onChoose} />
        </label>
        {props.pages.length > 0 && (
          <button type="button" className="btn" disabled={props.disabled} onClick={props.onFinish}>
            <Check size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("finishScan", { count: props.pages.length })}
          </button>
        )}
      </div>
    </>
  );
}

/** One straightened page: its filter, and Adjust corners · Retake · Delete · Move (FR-DOC-006 to -008). */
function PageView(props: {
  page: ScanPage;
  index: number;
  total: number;
  disabled: boolean;
  onFilter: (filter: PageFilter) => void;
  onAdjust: () => void;
  onRetake: () => void;
  onRetakeFile: (files: File[]) => void;
  onDelete: () => void;
  onMove: (to: number) => void;
  onDone: () => void;
  onAddPage?: () => void;
}) {
  const { t } = useTranslation();
  const { page, index } = props;
  return (
    <div className="scan-page">
      <h3>{t("pageNofM", { n: index + 1, total: props.total })}</h3>
      {!page.detected && <p className="warn-text">{t("edgesNotFound")}</p>}
      <img className="scan-result" src={page.url} alt={t("pageN", { n: index + 1 })} />
      <div className="segmented" role="radiogroup" aria-label={t("pageFilter")}>
        {FILTERS.map((f) => (
          <label key={f} className={page.filter === f ? "on" : ""}>
            <input
              type="radio"
              name="filter"
              className="sr-only"
              checked={page.filter === f}
              disabled={props.disabled}
              onChange={() => props.onFilter(f)}
            />
            {t(`filter_${f}`)}
          </label>
        ))}
      </div>
      <div className="btns">
        <button
          type="button"
          className="btn secondary small"
          disabled={props.disabled}
          onClick={props.onAdjust}
        >
          <Crop size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("adjustCorners")}
        </button>
        {props.onAddPage ? (
          <button
            type="button"
            className="btn secondary small"
            disabled={props.disabled}
            onClick={props.onRetake}
          >
            <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("retake")}
          </button>
        ) : (
          <label className="btn secondary small">
            <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("retake")}
            <PhotoInput onFiles={props.onRetakeFile} />
          </label>
        )}
        <button
          type="button"
          className="btn secondary small"
          disabled={props.disabled}
          onClick={props.onDelete}
        >
          <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("deletePage")}
        </button>
      </div>
      <div className="btns">
        <button
          type="button"
          className="btn secondary small"
          disabled={props.disabled || index === 0}
          onClick={() => props.onMove(index - 1)}
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          {t("moveEarlier")}
        </button>
        <button
          type="button"
          className="btn secondary small"
          disabled={props.disabled || index === props.total - 1}
          onClick={() => props.onMove(index + 1)}
        >
          {t("moveLater")}
          <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="btns scan-actions">
        {props.onAddPage && (
          <button type="button" className="btn secondary" disabled={props.disabled} onClick={props.onAddPage}>
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            {t("addPage")}
          </button>
        )}
        <button type="button" className="btn" disabled={props.disabled} onClick={props.onDone}>
          {t("allPages", { count: props.total })}
        </button>
      </div>
    </div>
  );
}

const CORNER_KEYS = ["cornerTopLeft", "cornerTopRight", "cornerBottomRight", "cornerBottomLeft"] as const;

/**
 * FR-DOC-006: the photo as taken, with the page outline and four handles to drag onto the paper's corners
 * (for white paper on a white table, where the edges can't be found). Arrow keys move a focused handle.
 */
function CornerEditor(props: { page: ScanPage; onCancel: () => void; onApply: (corners: Corners) => void }) {
  const { t } = useTranslation();
  const { page } = props;
  const [corners, setCorners] = useState<Corners>(page.corners);
  const [dragging, setDragging] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // Made and released by the same effect: React may mount it twice (StrictMode), and a URL released by the first
  // cleanup must not be the one shown.
  const [photoUrl, setPhotoUrl] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(page.photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [page.photo]);
  const clamp = (p: Point): Point => ({
    x: Math.min(page.width, Math.max(0, p.x)),
    y: Math.min(page.height, Math.max(0, p.y)),
  });
  const move = (i: number, p: Point) =>
    setCorners((c) => c.map((q, j) => (j === i ? clamp(p) : q)) as Corners);
  const toPhoto = (clientX: number, clientY: number): Point => {
    const box = svg.current!.getBoundingClientRect();
    return {
      x: ((clientX - box.left) / box.width) * page.width,
      y: ((clientY - box.top) / box.height) * page.height,
    };
  };
  // Handles are sized on screen, not in photo pixels: a 22 px ring with a 44 px touch area around it
  // (WCAG 2.5.5), whatever the photo's size. perPx: photo pixels per CSS pixel, kept up to date on resize.
  const [perPx, setPerPx] = useState(page.width / 343);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const update = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) setPerPx(page.width / width);
    };
    update();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    observer?.observe(el);
    // Also on window resize (a phone turned sideways), in case the observer's callback is held back.
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [page.width]);
  const ratio = page.width / page.height;
  return (
    <div className="scan-adjust">
      <p className="help">{t("adjustHelp")}</p>
      <p id="corner-keys" className="sr-only">
        {t("cornerKeysHint")}
      </p>
      {/* As wide as fits, but never taller than 65% of the screen: the photo keeps its shape. */}
      <div
        className="scan-adjust-frame"
        style={{ aspectRatio: `${page.width} / ${page.height}`, width: `min(100%, calc(65vh * ${ratio}))` }}
      >
        <img src={photoUrl} alt="" />
        <svg
          ref={svg}
          viewBox={`0 0 ${page.width} ${page.height}`}
          preserveAspectRatio="none"
          onPointerMove={(e) => dragging !== null && move(dragging, toPhoto(e.clientX, e.clientY))}
          onPointerUp={() => setDragging(null)}
          onPointerCancel={() => setDragging(null)}
        >
          <polygon className="scan-outline" points={corners.map((p) => `${p.x},${p.y}`).join(" ")} />
          {corners.map((p, i) => (
            <g key={CORNER_KEYS[i]}>
              <circle
                className="scan-handle-hit"
                cx={p.x}
                cy={p.y}
                r={22 * perPx}
                tabIndex={0}
                role="button"
                aria-label={t(CORNER_KEYS[i]!)}
                aria-describedby="corner-keys"
                onPointerDown={(e) => {
                  (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture(e.pointerId);
                  setDragging(i);
                }}
                onKeyDown={(e) => {
                  const d = Math.max(page.width, page.height) / 100;
                  const delta = {
                    ArrowLeft: [-d, 0],
                    ArrowRight: [d, 0],
                    ArrowUp: [0, -d],
                    ArrowDown: [0, d],
                  }[e.key];
                  if (delta) {
                    e.preventDefault();
                    move(i, { x: p.x + delta[0]!, y: p.y + delta[1]! });
                  }
                }}
              />
              <circle className="scan-handle" cx={p.x} cy={p.y} r={11 * perPx} aria-hidden="true" />
            </g>
          ))}
        </svg>
      </div>
      <div className="btns scan-actions">
        <button type="button" className="btn secondary" onClick={props.onCancel}>
          {t("cancel")}
        </button>
        <button type="button" className="btn" onClick={() => props.onApply(corners)}>
          {t("apply")}
        </button>
      </div>
    </div>
  );
}
