export function OrderList({ orders }: { orders: string[] }) {
  return <ul>{orders.map((order) => <li key={order}>{order}</li>)}</ul>;
}
