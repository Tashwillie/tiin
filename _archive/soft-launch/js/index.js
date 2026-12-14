// Scroll reveal
const io = new IntersectionObserver((entries) => {
  entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  });
}, { threshold: 0.12, rootMargin: '0px 0px -60px 0px' });
document.querySelectorAll('.reveal').forEach(el => io.observe(el));

// Smooth scroll to the guide band
(function () {
  const target = document.getElementById('guide');
  if (!target) return;
  const OFFSET = 88;
  document.querySelectorAll('a[href="#guide"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      const y = target.getBoundingClientRect().top + window.pageYOffset - OFFSET;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      if (history.replaceState) history.replaceState(null, '', '#guide');
    });
  });
})();

// Sticky top bar + mobile guide CTA
const nav = document.getElementById('topnav');
const sticky = document.getElementById('stickyCta');
const guideBlock = document.getElementById('guide');
let guideInView = false;
window.addEventListener('scroll', () => {
  if (nav) {
    if (window.scrollY > 20) nav.classList.add('scrolled'); else nav.classList.remove('scrolled');
  }
  if (sticky) {
    const past = window.scrollY > window.innerHeight * 0.6;
    sticky.classList.toggle('show', past && !guideInView);
  }
});
if (guideBlock && sticky) {
  new IntersectionObserver((entries) => {
    guideInView = entries[0].isIntersecting;
    if (guideInView) sticky.classList.remove('show');
  }, { threshold: 0.2 }).observe(guideBlock);
}
