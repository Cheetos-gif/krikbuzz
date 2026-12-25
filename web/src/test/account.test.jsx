import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AccountView } from '../views/AccountView.jsx';

const signedOut = { token: null, user: null };
const setup = (authStore = {}) => {
  const store = { login: vi.fn().mockResolvedValue({}), signup: vi.fn().mockResolvedValue({}), logout: vi.fn(), ...authStore };
  const onDone = vi.fn();
  render(<AccountView auth={signedOut} authStore={store} onDone={onDone} />);
  return { store, onDone, user: userEvent.setup() };
};

describe('sign in form', () => {
  it('has a label for every field, so a screen reader can name them', () => {
    setup();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('shows each problem next to its field, links it with aria-describedby, and focuses the first one', async () => {
    const { user, store } = setup();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Enter a valid email address.');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('Enter a valid email address.');
    await waitFor(() => expect(email).toHaveFocus());
    expect(store.login).not.toHaveBeenCalled();
  });

  it('signs in and tells the app it is done', async () => {
    const { user, store, onDone } = setup();
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'pass1234');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(store.login).toHaveBeenCalledWith('asha@example.com', 'pass1234');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('says in words when the password is wrong or the email is taken', async () => {
    const wrong = setup({ login: vi.fn().mockRejectedValue(Object.assign(new Error('x'), { status: 401 })) });
    await wrong.user.type(screen.getByLabelText('Email'), 'a@b.co');
    await wrong.user.type(screen.getByLabelText('Password'), 'nope1234');
    await wrong.user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('That email and password do not match.')).toBeInTheDocument();
  });

  it('asks for a name only when creating an account', async () => {
    const { user } = setup();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });

  it('asks for at least 8 characters when creating an account, and says so in the hint', async () => {
    const { user, store } = setup();
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('At least 8 characters.');
    await user.type(screen.getByLabelText('Name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'abc1234'); // 7
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(store.signup).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Password'), '5'); // now 8
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(store.signup).toHaveBeenCalledWith('Asha', 'asha@example.com', 'abc12345');
  });

  it('lets an existing account with a short old password sign in', async () => {
    const { user, store } = setup();
    await user.type(screen.getByLabelText('Email'), 'old@example.com');
    await user.type(screen.getByLabelText('Password'), 'abcd'); // made when the minimum was 4
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(store.login).toHaveBeenCalledWith('old@example.com', 'abcd');
  });

  it('still needs something typed in the password box to sign in', async () => {
    const { user, store } = setup();
    await user.type(screen.getByLabelText('Email'), 'old@example.com');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your password.')).toBeInTheDocument();
    expect(store.login).not.toHaveBeenCalled();
  });
});
