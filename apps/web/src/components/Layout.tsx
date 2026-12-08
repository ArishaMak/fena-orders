import { NavLink, Outlet } from 'react-router-dom';
import { useCart } from '../state/cart';
import { useIdentity } from '../state/identity';
import { useProfile } from '../api/queries';
import { SignIn } from './SignIn';

export function Layout() {
  const { email, signOut } = useIdentity();
  const { count } = useCart();
  const profile = useProfile();

  return (
    <>
      <header className="site-header">
        <div className="container bar">
          <span className="brand">Fena Shop</span>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Products
            </NavLink>
            <NavLink to="/cart">
              Cart
              {count > 0 && (
                <span className="count" aria-label={`${count} items`}>
                  {count}
                </span>
              )}
            </NavLink>
            <NavLink to="/orders">My orders</NavLink>
          </nav>
          {email && (
            <div className="who">
              <span>
                {profile.data ? `${profile.data.name} · ` : ''}
                {email}
                {profile.data &&
                  ` · ${profile.data.orderCurrency} · ${profile.data.deliveryCountry}`}
              </span>
              <button type="button" className="link" onClick={signOut}>
                Switch customer
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="container">{email ? <Outlet /> : <SignIn />}</main>
    </>
  );
}
