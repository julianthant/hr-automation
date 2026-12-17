import { createMobileHtmlReader, getHeic2anyAsset } from "@hr-automation/services/capture/assets";
import { join } from "node:path";
import {
  handleDeletePhoto,
  handleDiscard,
  handleFinalize,
  handleManifest,
  handleReorder,
  handleReplacePhoto,
  handleStart,
  handleUpload,
  handleValidate,
} from "@hr-automation/services/capture";
import {
  CAPTURE_PHOTOS_DIR,
  CAPTURE_UPLOADS_DIR,
  captureRegistrations,
  captureStore,
  makeCaptureFinalize,
  serializeCaptureSession,
} from "./capture-state.js";

const mobileHtml = createMobileHtmlReader(join(import.meta.dirname, "../../services/capture/mobile.html"));

export function captureService(dir: string) {
  const photos = { store: captureStore, photosDir: CAPTURE_PHOTOS_DIR };
  return {
    start: (body: Parameters<typeof handleStart>[0]) => handleStart(body, {
      store: captureStore, publicUrl: process.env.CAPTURE_PUBLIC_URL || undefined, onFinalize: makeCaptureFinalize(dir),
    }),
    manifest: (token: string, phoneInfo: { userAgent?: string; ip?: string }) =>
      handleManifest(token, { store: captureStore, phoneInfo }),
    upload: (body: Parameters<typeof handleUpload>[0]) => handleUpload(body, photos),
    deletePhoto: (body: Parameters<typeof handleDeletePhoto>[0]) => handleDeletePhoto(body, photos),
    finalize: (body: Parameters<typeof handleFinalize>[0]) => handleFinalize(body, { ...photos, uploadsDir: CAPTURE_UPLOADS_DIR }),
    discard: (body: Parameters<typeof handleDiscard>[0]) => handleDiscard(body, photos),
    replacePhoto: (body: Parameters<typeof handleReplacePhoto>[0]) => handleReplacePhoto(body, photos),
    reorder: (body: Parameters<typeof handleReorder>[0]) => handleReorder(body, { store: captureStore }),
    validate: (body: Parameters<typeof handleValidate>[0]) => handleValidate(body, { store: captureStore }),
    sessions: () => captureStore.listAll().map(serializeCaptureSession),
    subscribe: captureStore.subscribe.bind(captureStore),
    photo: (id: string, index: number) => {
      const photo = captureStore.getById(id)?.photos.find(item => item.index === index);
      return photo && { mime: photo.mime, path: join(CAPTURE_PHOTOS_DIR, id, photo.filename) };
    },
    registry: captureRegistrations,
    mobileHtml,
    heicAsset: getHeic2anyAsset,
  };
}
