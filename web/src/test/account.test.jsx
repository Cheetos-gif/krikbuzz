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
    await user.click(screen.getByRole('radio', { name: 'Create account' })); // the Sign in / Create account switch is a radio group
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });

  it('asks for at least 6 characters when creating an account, and says so in the hint', async () => {
    const { user, store } = setup();
    await user.click(screen.getByRole('radio', { name: 'Create account' }));
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('At least 6 characters.');
    await user.type(screen.getByLabelText('Name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), 'abc12'); // 5
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Use at least 6 characters.')).toBeInTheDocument();
    expect(store.signup).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Password'), '3'); // now 6
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(store.signup).toHaveBeenCalledWith('Asha', 'asha@example.com', 'abc123');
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

describe('the sign in screen as a whole', () => {
  it('offers Sign in and Create account as a radio group, with "Sign in" a single button', () => {
    setup();
    const group = screen.getByRole('radiogroup', { name: 'Sign in or create an account' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Sign in' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Create account' })).not.toBeChecked();
    expect(screen.getAllByRole('button', { name: 'Sign in' })).toHaveLength(1);
  });

  it('clears the problems when the fan switches between signing in and creating an account', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Create account' }));
    expect(screen.queryByText('Enter a valid email address.')).not.toBeInTheDocument();
  });

  it('Close and Escape both take the fan back, with nothing signed in', async () => {
    const { user, onDone, store } = setup();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}'); // focus is on the Close button, inside the screen
    expect(onDone).toHaveBeenCalledTimes(2);
    expect(store.login).not.toHaveBeenCalled();
  });
});

describe('the account sheet', () => {
  const signedIn = (role = 'fan') => ({ token: 't', user: { id: 1, name: 'Asha Verma', email: 'asha@example.com', role } });
  const open = (user = signedIn()) => {
    const store = { logout: vi.fn() };
    const onDone = vi.fn();
    render(<AccountView auth={user} authStore={store} onDone={onDone} />);
    return { store, onDone, user: userEvent.setup() };
  };

  it('says who is signed in, and shows the Admin badge only for an admin', () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Your account' })).toBeInTheDocument();
    expect(screen.getByText('Asha Verma')).toBeInTheDocument();
    expect(screen.getByText('asha@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Admin')).not.toBeInTheDocument();
  });

  it('shows the Admin badge for an admin', () => {
    open(signedIn('admin'));
    expect(screen.getByText('Admin')).toBeInTheDocument();
  });

  it('signs out and takes the fan back where they were', async () => {
    const { user, store, onDone } = open();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(store.logout).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it('closes with Close, with the backdrop, and with Escape', async () => {
    const { user, onDone } = open();
    const [backdrop, close] = screen.getAllByRole('button', { name: 'Close' });
    await user.click(close);
    await user.click(backdrop);
    await user.keyboard('{Escape}');
    expect(onDone).toHaveBeenCalledTimes(3);
  });
});
