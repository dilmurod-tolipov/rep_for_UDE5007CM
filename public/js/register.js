/**
 * Registration page.
 *
 * On success the new member is signed in straight away, so they land on the
 * catalogue able to borrow rather than having to type their password again.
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
  wirePasswordChecklist,
  safeRedirect,
} from './forms.js';

const form = document.querySelector('#register-form');
const submit = document.querySelector('#submit');
const fullName = form.elements.fullName;
const email = form.elements.email;
const password = form.elements.password;
const confirmation = form.elements.passwordConfirmation;

const next = safeRedirect(new URLSearchParams(window.location.search).get('next'));

wirePasswordToggle(password, document.querySelector('#toggle-password'));
wirePasswordChecklist(password, document.querySelector('#password-rules'));
clearErrorsOnInput(form);

currentUser().then((user) => {
  if (user) window.location.replace(next);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearAlert('#form-message');

  const valid = validateForm(form, {
    fullName: () => validators.fullName(fullName.value),
    email: () => validators.email(email.value),
    password: () => validators.newPassword(password.value),
    // Confirmation is a browser-side nicety: the API has no such field,
    // because retyping a password protects against a typo, not an attacker.
    passwordConfirmation: () => validators.confirmation(confirmation.value, password.value),
  });

  if (!valid) return;

  setBusy(submit, true, 'Creating your account…');

  try {
    await post('/auth/register', {
      fullName: fullName.value.trim(),
      email: email.value.trim(),
      password: password.value,
    });
  } catch (error) {
    setBusy(submit, false);

    // 409: the email is already registered. Point at the sign-in page rather
    // than leaving the visitor stuck.
    if (error.status === 409) {
      showAlert(
        '#form-message',
        `${error.message} If the account is yours, sign in instead.`,
        'warning',
      );
      email.focus();
      return;
    }

    if (error.isValidation && applyServerErrors(form, error)) return;

    showAlert('#form-message', error.message, 'danger');
    return;
  }

  // The account exists. Sign in with the same credentials so the member
  // arrives ready to borrow.
  try {
    await post('/auth/login', { email: email.value.trim(), password: password.value });
    clearCache();
    window.location.assign(next);
  } catch {
    // The account was created, so this must not look like a failure; send
    // them to sign in manually.
    window.location.assign(`/login.html?next=${encodeURIComponent(next)}&registered=1`);
  }
});
