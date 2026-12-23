import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import type { Loadable } from '../../components/loadable';
import { chatMessage, chatPage, DEV } from './chat.fixtures';
import type { ChatProblem } from './chatErrorMessage';
import { fromLatestPage, withMessages } from './chatLog';
import { ChatPanel, type ChatPanelProps, type ComposerState } from './ChatPanel';
import { toChatView, type ChatView } from './toChatView';

const NOW = new Date('2026-12-22T20:00:00.000Z');
const IDLE = { isLoading: false, hasFailed: false };
const ready = (view: ChatView): Loadable<ChatView> => ({ status: 'ready', data: view });
const viewOf = (first: number, last: number, userId: string | null = null) =>
  toChatView(fromLatestPage(chatPage(first, last)), userId, IDLE);

/** A panel whose draft can be typed into, as the page keeps it. */
function Harness(
  props: Omit<Partial<ChatPanelProps>, 'composer'> & { composer?: Partial<ComposerState> },
) {
  const [draft, setDraft] = useState(props.composer?.draft ?? '');
  return (
    <ChatPanel
      state={ready(viewOf(1, 3))}
      connection="connected"
      onLoadEarlier={() => undefined}
      onClose={() => undefined}
      now={NOW}
      {...props}
      composer={{
        audience: 'fan',
        onSend: () => undefined,
        isSending: false,
        problem: null,
        ...props.composer,
        draft,
        onDraftChange: setDraft,
      }}
    />
  );
}

function show(element: ReactElement) {
  const router = createMemoryRouter([{ path: '*', element }], {
    initialEntries: ['/matches/demo'],
  });
  return render(<RouterProvider router={router} />);
}

const field = () => screen.getByRole('textbox', { name: 'Your message' });
const sendButton = () => screen.getByRole('button', { name: /^Send message/ });

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

describe('the chat while it loads', () => {
  it('says that it is loading', () => {
    show(<Harness state={{ status: 'loading' }} />);

    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Loading the chat');
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
  });

  it('offers a retry after a failure', async () => {
    const onRetry = jest.fn();
    show(<Harness state={{ status: 'error', onRetry }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('The chat couldn’t be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says that nobody has posted yet', () => {
    show(<Harness state={ready(viewOf(1, 0))} />);

    expect(within(screen.getByRole('log')).getByText('No messages yet')).toBeInTheDocument();
  });
});

describe('the messages', () => {
  it('show who posted each one and when, in order', () => {
    show(<Harness state={ready(viewOf(1, 3))} />);

    const items = within(screen.getByRole('log')).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/^Asha Rao/);
    expect(items[1]).toHaveTextContent(/^Dev Malhotra/);
    expect(items[2]).toHaveTextContent(/^Asha Rao/);
    const time = items[0]!.querySelector('time')!;
    expect(time).toHaveAttribute('dateTime', chatMessage(1).createdAt);
    expect(items[0]).toHaveTextContent('Message 1');
  });

  it('call the reader’s own messages “You”', () => {
    show(<Harness state={ready(viewOf(1, 2, DEV.id))} />);

    const items = within(screen.getByRole('log')).getAllByRole('listitem');
    expect(items[1]).toHaveTextContent(/^You/);
  });

  it('show markup as the text it is, and never run it', () => {
    const text = '<img src=x onerror="window.hacked=1"><b>bold</b>';
    const log = withMessages(fromLatestPage(chatPage(1, 0, 0)), [chatMessage(1, { text })]);
    show(<Harness state={ready(toChatView(log, null, IDLE))} />);

    const list = screen.getByRole('log');
    expect(within(list).getByText(text)).toBeInTheDocument();
    expect(list.querySelector('img, b')).toBeNull();
  });

  it('name the fan of a grouped message for screen readers only', () => {
    const log = withMessages(fromLatestPage(chatPage(1, 0, 0)), [
      chatMessage(1),
      chatMessage(2, { user: chatMessage(1).user, createdAt: chatMessage(1).createdAt }),
    ]);
    show(<Harness state={ready(toChatView(log, null, IDLE))} />);

    const second = within(screen.getByRole('log')).getAllByRole('listitem')[1]!;
    expect(second).toHaveTextContent(/^Asha Rao, .*:Message 2$/);
  });

  it('offer older ones, and say where the chat starts', async () => {
    const onLoadEarlier = jest.fn();
    const { unmount } = show(
      <Harness state={ready(viewOf(51, 60))} onLoadEarlier={onLoadEarlier} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Show earlier messages' }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
    unmount();

    show(<Harness state={ready(viewOf(1, 10))} />);
    expect(screen.getByText('The chat of this match starts here')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show earlier messages' })).not.toBeInTheDocument();
  });

  it('say when older ones are loading, or could not be loaded', async () => {
    const onLoadEarlier = jest.fn();
    const loading = { ...viewOf(51, 60), earlier: 'loading' as const };
    const { unmount } = show(<Harness state={ready(loading)} />);
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Loading earlier messages');
    unmount();

    const failed = { ...viewOf(51, 60), earlier: 'failed' as const };
    show(<Harness state={ready(failed)} onLoadEarlier={onLoadEarlier} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Earlier messages couldn’t be loaded.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  });

  it('offer a way down to new messages that arrive while the reader is further up', async () => {
    function Growing() {
      const [view, setView] = useState(viewOf(1, 3));
      return (
        <>
          <button onClick={() => setView(viewOf(1, 5))}>Two more</button>
          <Harness state={ready(view)} />
        </>
      );
    }
    show(<Growing />);
    const list = screen.getByRole('log');
    // jsdom lays nothing out, so the list says itself how far it was scrolled.
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 2_000 },
      clientHeight: { configurable: true, value: 400 },
    });
    list.scrollTop = 200;
    fireEvent.scroll(list);

    await userEvent.click(screen.getByRole('button', { name: 'Two more' }));
    await userEvent.click(await screen.findByRole('button', { name: '2 new messages' }));

    expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();
    expect(list).toHaveFocus();
    expect(list.scrollTop).toBe(2_000);
  });

  it('keep the reader at the newest message as they arrive', async () => {
    function Growing() {
      const [view, setView] = useState(viewOf(1, 3));
      return (
        <>
          <button onClick={() => setView(viewOf(1, 4))}>One more</button>
          <Harness state={ready(view)} />
        </>
      );
    }
    show(<Growing />);
    const list = screen.getByRole('log');
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 2_000 },
      clientHeight: { configurable: true, value: 400 },
    });

    await userEvent.click(screen.getByRole('button', { name: 'One more' }));

    expect(list.scrollTop).toBe(2_000);
    expect(screen.queryByRole('button', { name: /new message/ })).not.toBeInTheDocument();
  });
});

describe('the connection', () => {
  it.each([
    ['connected', 'Live, messages arrive as they are posted'],
    ['connecting', 'Connecting'],
    ['lost', 'Reconnecting, new messages may be delayed'],
  ] as const)('says when it is %s', (connection, text) => {
    show(<Harness connection={connection} />);

    expect(screen.getByRole('status', { name: 'Chat connection' })).toHaveTextContent(text);
  });
});

describe('posting a message', () => {
  it('sends it with the Enter key', async () => {
    const onSend = jest.fn();
    show(<Harness composer={{ onSend }} />);

    await userEvent.type(field(), 'What a catch!{Enter}');

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(field()).toHaveValue('What a catch!');
  });

  it.each([
    ['nothing', ''],
    ['only spaces', '   '],
    ['only invisible characters', '\u200b\u200b'],
  ])('is not possible with %s', (_, draft) => {
    const onSend = jest.fn();
    show(<Harness composer={{ onSend, draft }} />);

    expect(sendButton()).toBeDisabled();
    fireEvent.submit(field().closest('form')!);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('counts down the last characters, and stops a message that is too long', () => {
    const { unmount } = show(<Harness composer={{ draft: 'x'.repeat(250) }} />);
    expect(screen.getByText('30')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
    unmount();

    show(<Harness composer={{ draft: 'x'.repeat(283) }} />);
    expect(screen.getByText('-3')).toBeInTheDocument();
    expect(screen.getByText('3 characters over the limit of 280.')).toBeInTheDocument();
    expect(field()).toHaveAccessibleDescription(/3 characters over the limit of 280\./);
    expect(sendButton()).toBeDisabled();
  });

  it('says that it is on its way, and waits for it', () => {
    show(<Harness composer={{ draft: 'Howzat', isSending: true }} />);

    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Posting your message');
    expect(sendButton()).toBeDisabled();
  });

  it('says when the moderator turned it down, and keeps the text to change it', () => {
    const problem: ChatProblem = { kind: 'rejected', message: 'This message can’t be posted.' };
    show(<Harness composer={{ draft: 'Something rude', problem }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('This message can’t be posted.');
    expect(field()).toHaveValue('Something rude');
    expect(field()).toHaveAccessibleDescription(/This message can’t be posted\./);
  });

  it('waits out the rate limit, counting down', () => {
    jest.useFakeTimers({ now: NOW });
    const problem: ChatProblem = {
      kind: 'rateLimited',
      message: 'You can post 5 messages every 10 seconds.',
      retryAt: NOW.getTime() + 3_000,
      seconds: 3,
    };
    show(<Harness composer={{ draft: 'One more', problem }} />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'You can post 5 messages every 10 seconds.',
    );
    expect(screen.getByRole('button', { name: 'Send message, possible in 3 s' })).toBeDisabled();
    act(() => jest.advanceTimersByTime(1_000));
    expect(screen.getByRole('button', { name: 'Send message, possible in 2 s' })).toBeDisabled();
    act(() => jest.advanceTimersByTime(2_000));
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
  });

  it('waits while the login is being checked', () => {
    show(<Harness composer={{ audience: 'checking', draft: 'Hello' }} />);

    expect(field()).toBeDisabled();
    expect(field()).toHaveAttribute('placeholder', 'Checking your login');
  });

  it('asks visitors to log in, and brings them back here', () => {
    show(<Harness composer={{ audience: 'guest' }} />);

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText(/Log in as a fan to post in the chat/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });

  it('tells administrators why they cannot post', () => {
    show(<Harness composer={{ audience: 'admin' }} />);

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(
      screen.getByText('Administrators run the match, so they read the chat without posting.'),
    ).toBeInTheDocument();
  });
});

describe('the keyboard', () => {
  it('closes the chat with Escape and with the close button', async () => {
    const onClose = jest.fn();
    show(<Harness onClose={onClose} />);

    await userEvent.click(field());
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Close fan chat' }));

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('reaches the messages, the field and the button in order', async () => {
    show(<Harness composer={{ draft: 'Shot!' }} />);

    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close fan chat' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('log')).toHaveFocus();
    await userEvent.tab();
    expect(field()).toHaveFocus();
    await userEvent.tab();
    expect(sendButton()).toHaveFocus();
  });
});
