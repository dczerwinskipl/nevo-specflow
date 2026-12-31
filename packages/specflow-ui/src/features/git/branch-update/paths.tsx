import { folderOf, nameOf } from '../changes/list/pathShortening';

/**
 * A path in the form of the row of a file (`FileRow`: the folder muted, then the name), whole: it wraps
 * instead of being cut, so the full path is readable on touch devices too, not only in a tooltip (8.2).
 */
export function FullPath({
  path,
  className = '',
}: {
  readonly path: string;
  readonly className?: string;
}) {
  const folder = folderOf(path);

  return (
    <span
      className={`flex min-w-0 flex-wrap items-baseline gap-x-1.5 ${className}`}
      title={path}
      data-full-path=""
    >
      {folder ? (
        <span className="min-w-0 font-mono text-content-muted [overflow-wrap:anywhere]">
          {folder}
        </span>
      ) : null}
      <span className="text-label-md text-content-primary [overflow-wrap:anywhere]">
        {nameOf(path)}
      </span>
    </span>
  );
}

export function PathList({ paths }: { readonly paths: readonly string[] }) {
  return (
    <ul className="grid min-w-0 gap-0.5 text-body-sm">
      {paths.map((path) => (
        <li key={path} className="min-w-0">
          <FullPath path={path} />
        </li>
      ))}
    </ul>
  );
}

/** Settings as Git names them. The name of a branch can be in one, so it is no path. */
export function SettingList({ names }: { readonly names: readonly string[] }) {
  return (
    <ul className="grid min-w-0 gap-0.5 font-mono text-body-sm [overflow-wrap:anywhere]">
      {names.map((name) => (
        <li key={name}>{name}</li>
      ))}
    </ul>
  );
}
