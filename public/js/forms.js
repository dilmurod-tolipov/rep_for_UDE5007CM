/**
 * Form handling shared by every page that submits something.
 *
 * Client-side validation here exists for the person filling the form in: it
 * answers immediately, without a round trip. It is not a security measure.
 * The server repeats every check, because anything can post straight to the
 * API, and the rules below deliberately mirror the ones in
 * src/validators/ so the two give the same answer.
 */

/** The server's own password policy, restated for instant feedback. */
export const PASSWORD_RULES = [
  { test: (value) => value.length >= 8, label: 'at least 8 characters' },
  { test: (value) => /\p{L}/u.test(value), label: 'at least one letter' },
  { test: (value) => /\d/.test(value), label: 'at least one number' },
];

export const validators = {
  fullName(value) {
    const trimmed = value.trim();
    if (!trimmed) return 'Please enter your full name.';
    if (trimmed.length < 2 || trimmed.length > 120) {
      return 'Your name must be between 2 and 120 characters.';
    }
    if (!/^[\p{L}\p{M}'\-.\s]+$/u.test(trimmed)) {
      return 'Your name may only contain letters, spaces, apostrophes and hyphens.';
    }
    return null;
  },

  email(value) {
    const trimmed = value.trim();
    if (!trimmed) return 'Please enter your email address.';
    // Deliberately loose: the browser and the server both check properly, and
    // an over-strict pattern here would reject valid addresses.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return 'Please enter a valid email address.';
    }
    if (trimmed.length > 255) return 'That email address is too long.';
    return null;
  },

  newPassword(value) {
    if (!value) return 'Please choose a password.';

    const unmet = PASSWORD_RULES.filter((rule) => !rule.test(value));
    if (unmet.length > 0) {
      return `Your password needs ${unmet.map((rule) => rule.label).join(', ')}.`;
    }

    // bcrypt ignores anything past 72 bytes, so the server rejects it rather
    // than silently truncating; say so before the request is made.
    if (new TextEncoder().encode(value).length > 72) {
      return 'Your password is too long; please use 72 characters or fewer.';
    }

    return null;
  },

  currentPassword(value) {
    if (!value) return 'Please enter your password.';
    return null;
  },

  confirmation(value, other) {
    if (!value) return 'Please repeat your password.';
    if (value !== other) return 'The two passwords do not match.';
    return null;
  },
};

/**
 * The message element belonging to one field.
 *
 * The search is scoped to the field's own form rather than the whole
 * document, because two forms on one page may legitimately share a field
 * name: the staff page has a `description` on both the book form and the
 * section form. Searching the document would put every message in the first
 * of them.
 */
function findFeedback(input) {
  return (input.form ?? document).querySelector(`[data-error-for="${input.name}"]`);
}

/** Marks one field as invalid and shows the message beneath it. */
export function setFieldError(input, message) {
  if (!input) return;

  input.classList.add('is-invalid');
  input.setAttribute('aria-invalid', 'true');

  const feedback = findFeedback(input);

  if (feedback) {
    feedback.textContent = message;
    // Bootstrap only reveals .invalid-feedback when it is a sibling of the
    // invalid control. Where the input sits inside an .input-group (the
    // password fields, which carry a show/hide button) that is not the case,
    // so the message is shown explicitly.
    feedback.classList.add('d-block');
  }
}

/** Clears the error state of one field. */
export function clearFieldError(input) {
  if (!input) return;

  input.classList.remove('is-invalid');
  input.removeAttribute('aria-invalid');

  const feedback = findFeedback(input);

  if (feedback) {
    feedback.textContent = '';
    feedback.classList.remove('d-block');
  }
}

/** Clears every field error in a form. */
export function clearFormErrors(form) {
  for (const input of form.querySelectorAll('.is-invalid')) {
    clearFieldError(input);
  }
}

/**
 * Runs a map of field name to validator function, marks whatever failed, and
 * moves focus to the first problem so a keyboard or screen-reader user is
 * taken straight to it.
 *
 * @param {HTMLFormElement} form
 * @param {Record<string, () => string|null>} checks
 * @returns {boolean} true when everything passed
 */
export function validateForm(form, checks) {
  clearFormErrors(form);

  let firstInvalid = null;

  for (const [name, check] of Object.entries(checks)) {
    const message = check();

    if (message) {
      const input = form.elements[name];
      setFieldError(input, message);
      firstInvalid = firstInvalid ?? input;
    }
  }

  if (firstInvalid) firstInvalid.focus();

  return firstInvalid === null;
}

/**
 * Applies a 422 from the API to the form, so the server's own messages appear
 * beside the fields they belong to.
 *
 * @param {HTMLFormElement} form
 * @param {import('./api.js').ApiError} error
 * @returns {boolean} true when at least one message was placed on a field
 */
export function applyServerErrors(form, error) {
  const fieldErrors = error.fieldErrors?.() ?? new Map();
  let placed = false;
  let firstInvalid = null;

  for (const [field, message] of fieldErrors) {
    const input = form.elements[field];

    if (input) {
      setFieldError(input, message);
      firstInvalid = firstInvalid ?? input;
      placed = true;
    }
  }

  if (firstInvalid) firstInvalid.focus();

  return placed;
}

/** Clears a field's error as soon as the person starts correcting it. */
export function clearErrorsOnInput(form) {
  form.addEventListener('input', (event) => {
    if (event.target.classList?.contains('is-invalid')) {
      clearFieldError(event.target);
    }
  });
}

/**
 * Wires a show/hide button to a password field.
 * @param {HTMLInputElement} input
 * @param {HTMLButtonElement} button
 */
export function wirePasswordToggle(input, button) {
  if (!input || !button) return;

  button.addEventListener('click', () => {
    const revealed = input.type === 'text';

    input.type = revealed ? 'password' : 'text';
    button.textContent = revealed ? 'Show' : 'Hide';
    button.setAttribute('aria-label', revealed ? 'Show password' : 'Hide password');
    button.setAttribute('aria-pressed', String(!revealed));
    input.focus();
  });
}

/**
 * Live feedback on how a new password measures up, so the rules are visible
 * while typing rather than only after a failed submission.
 *
 * @param {HTMLInputElement} input
 * @param {HTMLElement} list a <ul> whose items carry data-rule indexes
 */
export function wirePasswordChecklist(input, list) {
  if (!input || !list) return;

  const items = [...list.querySelectorAll('[data-rule]')];

  const update = () => {
    for (const item of items) {
      const rule = PASSWORD_RULES[Number.parseInt(item.dataset.rule, 10)];
      const met = Boolean(input.value) && rule.test(input.value);

      item.classList.toggle('lms-rule-met', met);
      const marker = item.querySelector('[data-rule-marker]');
      if (marker) marker.textContent = met ? '✓' : '•';
    }
  };

  input.addEventListener('input', update);
  update();
}

/**
 * Where to go after signing in.
 *
 * Only a path on this site is accepted. Without that check, a link such as
 * /login.html?next=https://example.com would send a freshly signed-in member
 * to someone else's page, which is the classic open-redirect used to make a
 * phishing page look like part of the real site.
 *
 * @param {string|null} candidate
 * @param {string} fallback
 * @returns {string}
 */
export function safeRedirect(candidate, fallback = '/catalogue.html') {
  if (!candidate) return fallback;

  // A path, not a URL: one leading slash, and not '//host' which a browser
  // reads as another origin.
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback;
  if (candidate.includes('\\')) return fallback;

  return candidate;
}
