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
