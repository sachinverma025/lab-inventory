/**
 * Shrink a photo in the browser before uploading it.
 *
 * Phone cameras make 4-12 MB pictures. The server shrinks them to 1600 px
 * anyway, so sending the full file only wastes mobile data, and on Vercel a
 * request that big can be refused before it reaches the app. Small images
 * (and anything we can't decode, like HEIC on some browsers) go up as-is.
 */
const MAX_SIDE = 1600;
const SMALL_ENOUGH = 900 * 1024; // under ~0.9 MB: leave it alone

export async function shrinkImage(file: Blob): Promise<Blob> {
  if (file.size <= SMALL_ENOUGH || !file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    return out && out.size < file.size ? out : file;
  } catch {
    return file; // the server will still validate and shrink it
  }
}

/** FormData with the (shrunk) photo under "file", as the photo API expects. */
export async function photoForm(file: Blob): Promise<FormData> {
  const form = new FormData();
  const small = await shrinkImage(file);
  form.append("file", small, small === file && file instanceof File ? file.name : "photo.jpg");
  return form;
}
