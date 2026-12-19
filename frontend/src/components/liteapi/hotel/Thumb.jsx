import React, { useEffect, useState } from 'react';

// Hotel photos are large (about 340 KB, some over 1 MB) and the photo host has no small versions.
// wsrv.nl (a free public image resizer) gives a small WebP of the same photo; only the photo address
// is sent to it. If it fails, the original photo is used instead.
export function thumbUrl(url, w = 480) {
  if (!url || !/^https:\/\//i.test(url) || /(^|\.)wsrv\.nl\//i.test(url)) return url;
  return `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=${w}&output=webp&q=72&we`;
}

/** <img> that loads the small version first. w = width wanted (CSS pixels x about 1.5). */
export default function Thumb({ src, w = 480, alt = '', onFail, ...rest }) {
  const [orig, setOrig] = useState(false);
  useEffect(() => { setOrig(false); }, [src]);
  if (!src) return null;
  const url = orig ? src : thumbUrl(src, w);
  return (
    <img src={url} alt={alt} {...rest}
      onError={(e) => { if (!orig && url !== src) setOrig(true); else if (onFail) onFail(e); }} />
  );
}
