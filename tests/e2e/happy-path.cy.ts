describe('E2E: Happy path', () => {
  const email = 'alice@example.com';

  it('signs in, adds an available product to cart, checks out, pays, receives email, and views the order', () => {
    cy.intercept('POST', '**/api/orders').as('createOrder');
    cy.intercept('POST', '**/api/orders/*/pay').as('payOrder');

    cy.signInByEmail(email);

    cy.contains('button:not([disabled])', /add to cart/i)
      .first()
      .click();

    cy.visit('/cart');
    cy.contains('a, button', /go to checkout|checkout/i)
      .first()
      .click();
    cy.url().should('include', '/checkout');

    cy.contains('button', /place order|create order|submit order/i).click();
    cy.wait('@createOrder').its('response.statusCode').should('be.oneOf', [200, 201]);

    cy.contains('button', /simulate successful payment/i).click();
    cy.wait('@payOrder').its('response.statusCode').should('be.oneOf', [200, 201]);

    cy.contains(/\bpaid\b/i).should('be.visible');
    cy.contains(/confirmation|sent to you|email/i, { timeout: 10_000 }).should('exist');

    cy.visit('/orders');
    cy.contains(/\bpaid\b/i).should('be.visible');
  });
});
