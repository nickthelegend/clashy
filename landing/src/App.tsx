import { TopNav, FloatNav, Hero } from './sections/Top'
import { How } from './sections/How'
import { Rail } from './sections/Rail'
import { ArenaSection, Break, Join, Footer } from './sections/Bottom'
import { DownloadPage } from './sections/Download'
import { Waitlist } from './sections/Waitlist'
import { CreatorsPage, PressPage, SponsorsPage } from './sections/Partners'
import { PAGES } from './pages'

export default function App() {
  const path = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : ''
  if (typeof document !== 'undefined' && PAGES[path]) document.title = PAGES[path].title
  if (path === '/download') return <DownloadPage />
  if (path === '/sponsors') return <SponsorsPage />
  if (path === '/creators') return <CreatorsPage />
  if (path === '/press') return <PressPage />
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <TopNav />
      <FloatNav />
      <main id="main">
        <Hero />
        <How />
        <Waitlist />
        <Rail />
        <ArenaSection />
        <Break />
        <Join />
      </main>
      <Footer />
    </>
  )
}
