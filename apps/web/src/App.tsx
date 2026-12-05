import { Link, Route, Routes } from 'react-router-dom';

export default function App() {
  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: 24, fontFamily: 'sans-serif' }}>
      <header style={{ display: 'flex', gap: 16, marginBottom: 24 }}>
        <Link to="/">Products</Link>
        <Link to="/cart">Cart</Link>
        <Link to="/checkout">Checkout</Link>
        <Link to="/orders">Orders</Link>
      </header>
      <Routes>
        <Route path="/" element={<div>Products placeholder</div>} />
        <Route path="/cart" element={<div>Cart placeholder</div>} />
        <Route path="/checkout" element={<div>Checkout placeholder</div>} />
        <Route path="/orders" element={<div>Orders placeholder</div>} />
        <Route path="/orders/:id" element={<div>Order details placeholder</div>} />
      </Routes>
    </div>
  );
}
