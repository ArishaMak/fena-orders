describe('E2E: Refund flow', () => {
  const email = 'alice@example.com';

  it('pays an order and completes a full refund after confirmation', () => {
    cy.intercept('POST', '**/api/orders').as('createOrder');
    cy.intercept('POST', '**/api/orders/*/pay').as('payOrder');
    cy.intercept('POST', '**/api/orders/*/refund').as('refundOrder');

    cy.signInByEmail(email);
    cy.contains('button:not([disabled])', /add to cart/i)
      .first()
      .click();

    cy.visit('/cart');
    cy.contains('a, button', /go to checkout|checkout/i)
      .first()
      .click();
    cy.contains('button', /place order|create order|submit order/i).click();
    cy.wait('@createOrder').its('response.statusCode').should('be.oneOf', [200, 201]);

    cy.contains('button', /simulate successful payment/i).click();
    cy.wait('@payOrder').its('response.statusCode').should('be.oneOf', [200, 201]);
    cy.contains(/\bpaid\b/i).should('be.visible');

    cy.contains('button', /refund/i)
      .first()
      .click();
    cy.contains('button', /confirm|yes|refund/i)
      .last()
      .click();

    cy.wait('@refundOrder').its('response.statusCode').should('be.oneOf', [200, 201]);
    cy.contains(/\brefunded\b/i).should('be.visible');
  });
});
