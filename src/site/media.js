// Where the site's media lives. The page itself is a single file (it can be
// opened from disk or loaded by the Hugging Face Space), so the stills and the
// film are fetched from this repository at a pinned commit: the URLs never
// change under a published page. raw.githubusercontent.com sends CORS headers
// and image types; the video is served as a generic binary, which <video>
// accepts (crossorigin) and which is re-typed through a Blob when a browser
// will not.

export const REPO = 'raycoding1-collab/garden';
// commit that holds site/media/ and film/ (updated when the media changes)
export const MEDIA_SHA = 'c9da653b81e6e8a818b7d31ba1ba955ed837854b';

const local = !! ( import.meta.env && import.meta.env.DEV ) || typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test( location.hostname ) && new URLSearchParams( location.search ).get( 'media' ) === 'local';

export const RAW = `https://raw.githubusercontent.com/${REPO}/${MEDIA_SHA}/`;
export const MEDIA = local ? './site/media/' : RAW + 'site/media/';
export const FILM_1080 = local ? './film/lumen-grove-1080p.mp4' : RAW + 'film/lumen-grove-1080p.mp4';

export const posterSet = ( id ) => ( {
	src: `${MEDIA}posters/${id}-1600.jpg`,
	srcset: `${MEDIA}posters/${id}-960.jpg 960w, ${MEDIA}posters/${id}-1600.jpg 1600w`
} );

export const filmSources = () => ( {
	mp4_720: MEDIA + 'lumen-grove-720p.mp4',
	webm_720: MEDIA + 'lumen-grove-720p.webm',
	mp4_1080: FILM_1080,
	poster: MEDIA + 'film-poster.jpg'
} );
