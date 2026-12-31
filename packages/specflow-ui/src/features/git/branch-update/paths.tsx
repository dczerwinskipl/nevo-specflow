import { pathParts } from '../../../shared/paths/pathParts';

/**
 * A path as the app shows it (the file name, its folder muted), whole: the folder wraps instead of
 * being cut, so the full path is readable on touch devices too, not only in a tooltip (8.2).
 */
export function FullPath({
  path,
  className = '',
}: {
  readonly path: string;
  readonly className?: string;
}) {
  const { name, folder } = pathParts(path, undefined);

  return (
    <span
      className={`flex min-w-0 flex-wrap items-baseline gap-x-2 ${className}`}
      title={path}
      data-full-path=""
    >
      <span className="text-content-primary [overflow-wrap:anywhere]">{name}</span>
      {folder ? (
        <span className="min-w-0 text-content-muted [overflow-wrap:anywhere]">{folder}</span>
      ) : null}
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
