import { useQuery } from "@tanstack/react-query";
import { api } from "./client.ts";

/** US-18 (FR-DOC-011): one condition photo. Admin only (CR-004). */
export interface Photo {
  id: string;
  fileId: string;
  caption: string | null;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export interface PhotoSets {
  moveIn: Photo[];
  moveOut: Photo[];
  /** FR-DOC-011: 60 per set. */
  max: number;
}

export type PhotoSetKind = "move-in" | "move-out";

export const photoSetsKey = (tenancyId: string) => ["photo-sets", tenancyId] as const;
export const unitPhotosKey = (unitId: string) => ["unit-photos", unitId] as const;

export function usePhotoSets(tenancyId: string) {
  return useQuery({
    queryKey: photoSetsKey(tenancyId),
    queryFn: () => api<PhotoSets>("GET", `/tenancies/${tenancyId}/photo-sets`),
  });
}

/** US-19 (FR-DOC-013): a unit's general photos, for viewings. Agents see those of available units. */
export function useUnitPhotos(unitId: string) {
  return useQuery({
    queryKey: unitPhotosKey(unitId),
    queryFn: () => api<{ photos: Photo[]; max: number }>("GET", `/units/${unitId}/photos`),
  });
}

/** Served only after the API's permission check (FR-DOC-003); the thumbnail is 320 px. */
export const photoUrl = (fileId: string, thumb = false) =>
  `/api/v1/files/${fileId}${thumb ? "?size=thumb" : ""}`;

export const photosApi = {
  /** One photo per request, the JPEG or PNG itself as the body (prepared by `preparePhoto`). */
  add: (tenancyId: string, kind: PhotoSetKind, photo: Blob) =>
    api<{ photo: Photo }>("POST", `/tenancies/${tenancyId}/photo-sets/${kind}/photos`, photo),
  addToUnit: (unitId: string, photo: Blob) => api<{ photo: Photo }>("POST", `/units/${unitId}/photos`, photo),
  caption: (photoId: string, caption: string | null) =>
    api<{ photo: Photo }>("PATCH", `/photos/${photoId}`, { caption }),
  remove: (photoId: string) => api<void>("DELETE", `/photos/${photoId}`),
};
