'use client';

import { PlaySetEditor } from 'playset';
import 'playset/styles.css';

/**
 * Full PlaySet studio embedded inside an existing React or Next.js page.
 * Pair this with createPlaySetHandler({ basePath: '/api/playset', ... }) on your server.
 */
export function EmbeddedStudio() {
  return (
    <div style={{ height: '100vh' }}>
      <PlaySetEditor
        apiBase="/api/playset"
        defaultTheme="dark"
        onClipReady={(clip) => {
          console.log('Recorded 3D take:', clip.seconds, 'seconds', clip.ext);
        }}
        onRenderComplete={(result) => {
          console.log('Finished AI render:', result.id, result.url);
        }}
      />
    </div>
  );
}

/**
 * Pure client-side 3D shot builder (no backend or OpenRouter key required).
 * Users build 3D sets, direct characters, record takes, and receive the recorded WebM blob in onClipReady.
 */
export function ThreeDOnlyStudio() {
  return (
    <div style={{ height: '800px' }}>
      <PlaySetEditor
        apiBase={null}
        onClipReady={(clip) => {
          console.log('Local take ready for custom pipeline:', clip.blob.size, 'bytes');
        }}
      />
    </div>
  );
}
