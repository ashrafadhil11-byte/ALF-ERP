// iPhone and iPad: two fingers would zoom the whole app like a web page. While they do, the fixed bars at the bottom
// blink, and afterwards the page can stay out of place. Safari sends its own "gesture" events for this; nothing else
// uses them. Other phones are covered by touch-action in index.css.
export function installNoZoom(doc: Document = document) {
    const stop = (e: Event) => e.preventDefault();
    const names = ['gesturestart', 'gesturechange'];
    names.forEach(n => doc.addEventListener(n, stop, { passive: false }));
    return () => names.forEach(n => doc.removeEventListener(n, stop));
}
