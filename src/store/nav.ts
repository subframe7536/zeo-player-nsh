// Navigation deep link: artist detail.
import { openArtistIn } from "./ui";

/** Open the Artists view and select `name` (shared by home top artists, artist links,
 * and command palette). Exits full-screen first so artist links work from full player too. */
export function openArtist(name: string): void {
  openArtistIn(name);
}
