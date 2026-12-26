import createArt from '../assets/mascot-create-account.svg?raw';
import signInArt from '../assets/mascot-sign-in.svg?raw';

// The sign in and create account artwork, drawn INTO the page, not through <img>. Its lettering ("KRIK BUZZ") uses
// Archivo, and a font loaded by the page is not available inside an image. The files are ours (see
// docs/redesign/assets), so putting their markup in the page is safe.
// Red with the ball that broke the stumps for sign in, lime with the helmet and bat for create account.
export function Mascot({ mode }) {
  return (
    <div key={mode} className="auth-art-slam">
      <div className="auth-art-inner" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mode === 'signup' ? createArt : signInArt }} />
    </div>
  );
}
