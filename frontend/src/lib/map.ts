// Base map tiles. OpenStreetMap's public tile server is fine for development and
// light internal use; for production traffic switch to a paid/self-hosted tile
// provider (OSM tile usage policy) — change it here only.
export const TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
}
