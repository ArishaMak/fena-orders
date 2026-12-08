import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Cart } from './pages/Cart';
import { Checkout } from './pages/Checkout';
import { NotFound } from './pages/NotFound';
import { OrderDetails } from './pages/OrderDetails';
import { Orders } from './pages/Orders';
import { Products } from './pages/Products';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Products />} />
        <Route path="cart" element={<Cart />} />
        <Route path="checkout" element={<Checkout />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetails />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
