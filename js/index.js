// Scroll reveal
const io = new IntersectionObserver((entries) => {
  entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  });
}, { threshold: 0.12, rootMargin: '0px 0px -60px 0px' });
document.querySelectorAll('.reveal').forEach(el => io.observe(el));

// Sticky top bar + mobile guide CTA
const nav = document.getElementById('topnav');
const sticky = document.getElementById('stickyCta');
const guideBlock = document.getElementById('guide');
const guideModal = document.getElementById('guideModal');
let guideInView = false;
window.addEventListener('scroll', () => {
  if (nav) {
    if (window.scrollY > 20) nav.classList.add('scrolled'); else nav.classList.remove('scrolled');
  }
  if (sticky) {
    const past = window.scrollY > window.innerHeight * 0.6;
    const modalOpen = guideModal && !guideModal.hidden;
    sticky.classList.toggle('show', past && !guideInView && !modalOpen);
  }
});
if (guideBlock && sticky) {
  new IntersectionObserver((entries) => {
    guideInView = entries[0].isIntersecting;
    if (guideInView) sticky.classList.remove('show');
  }, { threshold: 0.2 }).observe(guideBlock);
}

// Free guide form. The PDF downloads in the browser.
// TODO(guide-email): do not send email from here. The delivery email
// (guide attached, plus a link to /investor-programme) is not agreed yet.
// When the copy is signed off, send it from the existing email path Tash chooses.
// Do not add a new email service or credentials for this.
(function () {
  const modal = document.getElementById('guideModal');
  const form = document.getElementById('guideForm');
  if (!modal || !form) return;

  const firstName = document.getElementById('guideFirstName');
  const lastName = document.getElementById('guideLastName');
  const email = document.getElementById('guideEmail');
  const thanks = document.getElementById('guideThanks');
  const intro = document.getElementById('guideModalIntro');
  const submit = document.getElementById('guideSubmit');
  let lastFocus = null;

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function setInvalid(input, bad) {
    input.closest('.field').classList.toggle('invalid', !!bad);
  }

  function openModal() {
    lastFocus = document.activeElement;
    thanks.hidden = true;
    intro.hidden = false;
    submit.hidden = false;
    form.reset();
    form.querySelectorAll('.field').forEach(function (field) { field.classList.remove('invalid'); });
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (sticky) sticky.classList.remove('show');
    firstName.focus();
  }

  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.querySelectorAll('[data-open-guide]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      e.preventDefault();
      openModal();
    });
  });
  modal.querySelectorAll('[data-close-guide]').forEach(function (el) {
    el.addEventListener('click', closeModal);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  function downloadGuide() {
    const link = document.createElement('a');
    link.href = '/assets/responsible-investors-guide.pdf';
    link.download = 'Responsible-Investors-Guide.pdf';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    const firstBad = !firstName.value.trim();
    const emailBad = !validEmail(email.value.trim());
    setInvalid(firstName, firstBad);
    setInvalid(email, emailBad);
    if (firstBad || emailBad) return;

    submit.disabled = true;
    const details = {
      firstName: firstName.value.trim(),
      lastName: lastName.value.trim(),
      email: email.value.trim(),
    };

    // TODO(guide-email): /api/request-guide is a stub. It does not email the guide.
    try {
      await fetch('/api/request-guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
    } catch (err) {
      // The download still goes ahead if the stub route is unavailable.
    }

    downloadGuide();
    intro.hidden = true;
    submit.hidden = true;
    thanks.hidden = false;
    submit.disabled = false;
  });
})();
