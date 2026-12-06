import { render, screen } from '@testing-library/react';
import App from './App';

test('renders the BidBlitz brand in the navbar', () => {
  render(<App />);
  const brand = screen.getByText(/bidblitz/i);
  expect(brand).toBeInTheDocument();
});
