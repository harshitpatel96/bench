export interface CartItem {
  id: string;
  name: string;
  price: number;
  category: string;
  quantity: number;
}

export interface OrderTotal {
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
}

export interface OrderOptions {
  coupon?: string;
}
