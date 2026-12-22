import { TopNav } from './Top'

export function NotFound() {
  return (
    <>
      <TopNav base="/" />
      <main id="main" className="nf">
        <img src="/art/tile-duel.webp" alt="" width="320" height="320" />
        <h1>No clash here.</h1>
        <a className="btn btn-white" href="/">
          Take me home
        </a>
      </main>
    </>
  )
}
