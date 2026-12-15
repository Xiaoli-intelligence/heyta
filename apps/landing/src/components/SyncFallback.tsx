/** 无 WebGL、减少动效或分片失败时，设备图与三段正文仍可一起阅读。 */
export function SyncFallback(): React.JSX.Element {
  return (
    <div className="lp-sync__fallback" aria-hidden="true">
      <svg viewBox="0 0 480 260" fill="none" stroke="currentColor" strokeWidth="4">
        <rect x="40" y="40" width="100" height="184" rx="17" />
        <path d="M76 54h28M75 211h30M60 98h60M60 118h42M60 138h49" />
        <path d="M140 111Q189 44 240 111" strokeDasharray="5 8" />
        <rect x="233" y="70" width="202" height="138" rx="10" />
        <path d="M213 208h242l-12 12H225zM256 92h43M256 114h142M256 135h98" />
      </svg>
    </div>
  );
}
