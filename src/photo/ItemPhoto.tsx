import { useEffect, useState } from 'react';
import { getPhotoStore, type PhotoStore } from './remote';

interface Props {
  path: string;
  /** Defaults to the app-wide store. */
  store?: PhotoStore | null;
}

/**
 * An item's kept thumbnail (design §4.1 step 5), from the private bucket via a
 * short-lived signed URL. Shows nothing offline, signed out, or without a backend.
 */
export function ItemPhoto({ path, store }: Props) {
  const photos = store === undefined ? getPhotoStore() : store;
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photos) return;
    let cancelled = false;
    photos.url(path).then(
      (u) => {
        if (!cancelled) setUrl(u);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [photos, path]);

  if (!url) return null;
  return <img className="item-photo" src={url} alt="Photo of this item" />;
}
