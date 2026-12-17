// Registers every finance screen on a stack navigator (Admin portal and the
// Director's stack), each with a back header. Route params are passed through
// as props, so navigate('FinStatements', { adm_no }) works.
import React from 'react';
import { StackPage } from '../admin/StackPage';
import FeeDesk from '../admin/FeeDesk';
import PaymentMethods from '../admin/PaymentMethods';
import FinanceHome from './FinanceHome';
import Ledger from './Ledger';
import Cashbook from './Cashbook';
import Banking from './Banking';
import OtherIncome from './OtherIncome';
import VerifyDocument from './VerifyDocument';
import Billing from './Billing';
import Invoices from './Invoices';
import Adjustments from './Adjustments';
import Sponsors from './Sponsors';
import Defaulters from './Defaulters';
import PaymentPlans from './PaymentPlans';
import Statements from './Statements';
import Reconcile from './Reconcile';
import Expenses from './Expenses';
import Suppliers from './Suppliers';
import Budget from './Budget';
import Approvals from './Approvals';
import Reports from './Reports';
import AuditLog from './AuditLog';
import FinanceSettings from './FinanceSettings';

const FeeDeskPage = (props) => <FeeDesk canRecord {...props} />;

const SCREENS = [
  ['FinHome', 'Finance', FinanceHome],
  ['FinFeeDesk', 'Fee desk', FeeDeskPage],
  ['FinLedger', 'Transactions', Ledger],
  ['FinCashbook', 'Cashbook', Cashbook],
  ['FinBanking', 'Banking & cheques', Banking],
  ['FinOtherIncome', 'Other income', OtherIncome],
  ['FinVerify', 'Verify a document', VerifyDocument],
  ['FinBilling', 'Fee structure & billing', Billing],
  ['FinInvoices', 'Invoices', Invoices],
  ['FinAdjustments', 'Discounts & adjustments', Adjustments],
  ['FinSponsors', 'Sponsors & bursaries', Sponsors],
  ['FinDefaulters', 'Collections', Defaulters],
  ['FinPlans', 'Payment plans', PaymentPlans],
  ['FinStatements', 'Statements & clearance', Statements],
  ['FinReconcile', 'Reconcile statements', Reconcile],
  ['FinExpenses', 'Expenses & petty cash', Expenses],
  ['FinSuppliers', 'Suppliers', Suppliers],
  ['FinBudget', 'Budget', Budget],
  ['FinApprovals', 'Approvals', Approvals],
  ['FinReports', 'Reports', Reports],
  ['FinAudit', 'Audit trail', AuditLog],
  ['FinSettings', 'Finance settings', FinanceSettings],
  ['FinPaymentDetails', 'Payment details', PaymentMethods],
];

const PAGES = SCREENS.map(([name, title, Component]) => {
  function Page({ navigation, route }) {
    return (
      <StackPage title={title} navigation={navigation}>
        <Component navigation={navigation} route={route} {...(route?.params || {})} />
      </StackPage>
    );
  }
  Page.displayName = `Finance(${name})`;
  return [name, Page];
});

/** Use inside a Stack.Navigator: {renderFinanceScreens(Stack)} */
export function renderFinanceScreens(Stack) {
  return PAGES.map(([name, Page]) => <Stack.Screen key={name} name={name} component={Page} />);
}

export const FINANCE_SCREEN_NAMES = SCREENS.map(([n]) => n);
