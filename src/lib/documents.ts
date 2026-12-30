import { toast } from "sonner";

/** The same limits as the server. */
export const MAX_DOCUMENTS = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** The files that can be uploaded, up to `room` of them. Says why the others can't. */
export function acceptPdfs(files: Iterable<File>, room: number): File[] {
  const accepted: File[] = [];
  for (const file of files) {
    if (file.type !== "application/pdf") toast.error(`${file.name} is not a PDF`);
    else if (file.size > MAX_FILE_BYTES) toast.error(`${file.name} is larger than 10MB`);
    else if (accepted.length >= room) {
      toast.error(`A case can have at most ${MAX_DOCUMENTS} documents`);
      break;
    } else accepted.push(file);
  }
  return accepted;
}
