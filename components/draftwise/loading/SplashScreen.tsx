"use client";

/**
 * First paint while the app hydrates.
 *
 * It paints the dashboard's own heading in the dashboard's own position: the
 * topbar height plus the full-view padding is reserved in .splash-view, so the
 * heading does not jump when the real dashboard replaces it.
 */
export function SplashScreen() {
  return (
    <section className="full-view splash-view" aria-busy="true" aria-label="Document library">
      <div className="full-view-heading">
        <div>
          <h1>Everything you have written, on this device.</h1>
        </div>
      </div>
    </section>
  );
}
