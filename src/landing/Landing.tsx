// STUB. Landing page: port of the original index.html body (its CSS is already in landing.css,
// extracted verbatim from index.html's inline <style>). Use ../theme/ThemeToggle for the top bar.
import { ThemeToggle } from "../theme/ThemeToggle.tsx";

export function Landing() {
  return (
    <header className="top">
      <div className="wrap nav">
        <a className="mark" href="app.html">Cyclical</a>
        <ThemeToggle />
        <a className="btn btn-primary" href="app.html">Open the app</a>
      </div>
    </header>
  );
}
