import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { invokeEdgeFunction } from '../lib/api';
import { PAYPAL_CLIENT_ID } from '../lib/paypal';

interface GooglePayButtonProps {
  courseId: string;
  price: number;
  onSuccess: () => void;
  onError: (message: string | null) => void;
}

// Own namespace, so this never interferes with the PayPal buttons' copy of the SDK.
const SDK_NAMESPACE = 'greckoPaypalGooglePay';
const GOOGLE_PAY_SRC = 'https://pay.google.com/gp/p/js/pay.js';
const PAYPAL_SRC = `https://www.paypal.com/sdk/js?client-id=${PAYPAL_CLIENT_ID}&currency=USD&intent=capture&components=googlepay`;

const scripts: Record<string, Promise<void>> = {};
const loadScript = (src: string, attributes: Record<string, string> = {}) => {
  scripts[src] ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
    el.onload = () => resolve();
    el.onerror = () => {
      delete scripts[src];
      el.remove();
      reject(new Error(`Could not load ${src}`));
    };
    document.head.appendChild(el);
  });
  return scripts[src];
};

/** Google Pay, processed by PayPal. Renders nothing if the account, device or backend doesn't support it. */
export const GooglePayButton: React.FC<GooglePayButtonProps> = ({ courseId, price, onSuccess, onError }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onSuccess, onError });
  callbacks.current = { onSuccess, onError };
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const setup = async () => {
      const status = await invokeEdgeFunction('google-pay', { action: 'status' });
      if (status.clientId !== PAYPAL_CLIENT_ID) {
        throw new Error('PAYPAL_CLIENT_ID on the server is not the one the app uses.');
      }

      await Promise.all([
        loadScript(GOOGLE_PAY_SRC),
        loadScript(PAYPAL_SRC, { 'data-namespace': SDK_NAMESPACE }),
      ]);

      const googlepay = (window as any)[SDK_NAMESPACE].Googlepay();
      const config = await googlepay.config();
      if (config.isEligible === false) throw new Error('This PayPal account cannot accept Google Pay.');

      const base = {
        apiVersion: config.apiVersion ?? 2,
        apiVersionMinor: config.apiVersionMinor ?? 0,
        allowedPaymentMethods: config.allowedPaymentMethods,
      };

      const capture = async (orderID: string) => {
        const result = await invokeEdgeFunction('google-pay', { action: 'capture', orderID });
        if (!result.success) throw new Error('The payment could not be confirmed.');
      };

      const succeed = () => {
        setProcessing(false);
        callbacks.current.onSuccess();
      };
      const fail = (err: any) => {
        console.error('Google Pay Error:', err);
        setProcessing(false);
        callbacks.current.onError(err?.message || 'Google Pay failed. Please try again.');
      };

      const onPaymentAuthorized = async (paymentData: any) => {
        setProcessing(true);
        try {
          const { orderID } = await invokeEdgeFunction('google-pay', { action: 'create', courseId });
          const { status: orderStatus } = await googlepay.confirmOrder({
            orderId: orderID,
            paymentMethodData: paymentData.paymentMethodData,
          });

          if (orderStatus === 'PAYER_ACTION_REQUIRED') {
            // The bank wants to verify the buyer. Close the Google Pay sheet first, then show that step.
            googlepay.initiatePayerAction({ orderId: orderID }).then(() => capture(orderID)).then(succeed, fail);
            return { transactionState: 'SUCCESS' };
          }
          if (orderStatus !== 'APPROVED') throw new Error('The payment was not approved.');

          await capture(orderID);
          succeed();
          return { transactionState: 'SUCCESS' };
        } catch (err: any) {
          fail(err);
          return {
            transactionState: 'ERROR',
            error: {
              intent: 'PAYMENT_AUTHORIZATION',
              reason: 'PAYMENT_DATA_INVALID',
              message: err?.message || 'Payment failed',
            },
          };
        }
      };

      const client = new (window as any).google.payments.api.PaymentsClient({
        environment: 'PRODUCTION',
        paymentDataCallbacks: { onPaymentAuthorized },
      });
      const ready = await client.isReadyToPay(base);
      if (!ready.result || cancelled || !containerRef.current) return;

      const button = client.createButton({
        buttonType: 'pay',
        buttonColor: 'white',
        buttonSizeMode: 'fill',
        onClick: () => {
          callbacks.current.onError(null);
          client.loadPaymentData({
            ...base,
            merchantInfo: config.merchantInfo,
            callbackIntents: ['PAYMENT_AUTHORIZATION'],
            transactionInfo: {
              countryCode: config.countryCode,
              currencyCode: 'USD',
              totalPriceStatus: 'FINAL',
              totalPrice: price.toFixed(2),
            },
          }).catch((err: any) => {
            // CANCELED means the buyer closed the sheet. Payment errors are already reported above.
            if (err?.statusCode !== 'CANCELED') console.error('Google Pay sheet:', err);
          });
        },
      });
      containerRef.current.replaceChildren(button);
    };

    setup().catch((err) => console.info('[Google Pay] Not available:', err?.message || err));
    return () => { cancelled = true; };
  }, [courseId, price]);

  return (
    <>
      <div ref={containerRef} className={`w-full h-12 empty:hidden ${processing ? 'hidden' : ''}`} />
      {processing && (
        <div className="flex items-center justify-center gap-2 p-4 text-sm text-gray-400">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" /> Confirming payment...
        </div>
      )}
    </>
  );
};
