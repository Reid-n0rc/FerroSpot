import Link from '../Link.tsx'

/** Any path that isn't a page. React escapes `path`, so it is safe to show. */
export default function NotFound({ path }: { path: string }) {
  return (
    <section className="page" aria-labelledby="page-title" data-testid="page-not-found">
      <h1 id="page-title" tabIndex={-1}>
        Page not found
      </h1>
      <p>
        There is no page at <code className="path">{path}</code>.
      </p>
      <p>
        <Link to="/">Go to the dashboard</Link>
      </p>
    </section>
  )
}
