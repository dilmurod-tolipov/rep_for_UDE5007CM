/**
 * Sign-in page.
 */

import { post } from './api.js';
import { showAlert, clearAlert, setBusy } from './layout.js';
import { currentUser, clearCache } from './session.js';
import {
  validators,
  validateForm,
  applyServerErrors,
  clearErrorsOnInput,
  wirePasswordToggle,
  safeRedirect,
} from './forms.js';

const form = document.querySelector('#login-form');
const submit = document.querySelector('#submit');
const email = form.elements.email;
const password = form.elements.password;

// Where to go afterwards: back to whatever page sent the visitor here, or the
// catalogue. safeRedirect refuses anything that is not a path on this site.
const next = safeRedirect(new URLSearchParams(window.location.search).get('next'));

wirePasswordToggle(password, document.querySelector('#toggle-password'));
clearErrorsOnInput(form);

// Arriving from registration, in the rare case the automatic sign-in failed.
if (new URLSearchParams(window.location.search).has('registered')) {
  showAlert('#form-message', 'Your account was created. Please sign in.', 'success');
}

// Someone already signed in has no business on this page.
currentUser().then((user) => {
  if (user) window.location.replace(next);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearAlert('#form-message');

  const valid = validateForm(form, {
    email: () => validators.email(email.value),
    password: () => validators.currentPassword(password.value),
  });

  if (!valid) return;

  setBusy(submit, true, 'Signing in…');

  try {
    await post('/auth/login', {
      email: email.value.trim(),
      password: password.value,
    });

    // The cached "who am I" answer belongs to the previous visitor.
    clearCache();
    window.location.assign(next);
  } catch (error) {
    setBusy(submit, false);

    // A 401 here is a wrong email or password, and the server deliberately
    // does not say which: telling the visitor would also tell an attacker
    // which addresses are registered.
    if (error.status === 401) {
      showAlert('#form-message', error.message, 'danger');
      password.value = '';
      password.focus();
      return;
    }

    if (error.isValidation && applyServerErrors(form, error)) return;

    if (error.status === 429) {
      showAlert('#form-message', error.message, 'warning');
      return;
    }

    showAlert('#form-message', error.message, 'danger');
  }
});

/*
 * On a copy running on this machine, show the passwords next to the two
 * accounts and let them be filled in with one click. Someone who has just
 * started the application has no way of knowing what they are, and hunting
 * through the documentation for a password is a poor first minute.
 *
 * Only on localhost. The deployed site reaches this code too, and there the
 * accounts are real: their passwords are not in the repository and are not
 * written here. The values below are the development defaults, which the
 * seeding script refuses to use when NODE_ENV=production, so a deployment
 * never has an account these would open.
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', ''];

if (LOCAL_HOSTS.includes(window.location.hostname)) {
  const accounts = [
    { email: 'librarian@library.test', password: 'Librarian#2026' },
    { email: 'member@library.test', password: 'Member#2026' },
  ];

  document.querySelectorAll('[data-demo-account]').forEach((item) => {
    const account = accounts.find((candidate) => candidate.email === item.dataset.demoAccount);
    if (!account) return;

    const code = document.createElement('code');
    code.className = 'ms-1';
    code.textContent = account.password;

    const fill = document.createElement('button');
    fill.type = 'button';
    fill.className = 'btn btn-link btn-sm p-0 ms-2 align-baseline';
    fill.textContent = 'Use this';
    fill.addEventListener('click', () => {
      form.elements.email.value = account.email;
      form.elements.password.value = account.password;
      form.elements.email.focus();
    });

    item.append(' \u00b7 ', code, fill);
  });

  const note = document.querySelector('[data-demo-note]');
  if (note) {
    note.textContent =
      'This copy is running on your computer, so the passwords are shown. ' +
      'They are the development defaults and cannot be used on a deployed site.';
  }
}
