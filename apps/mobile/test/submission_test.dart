import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/src/api/submission.dart';
import 'package:mobile/src/auth/auth_controller.dart';
import 'package:mobile/src/common/widgets/app_shell.dart';
import 'package:mobile/src/masters/master_models.dart';
import 'package:mobile/src/masters/master_repository.dart';
import 'package:mobile/src/registers/register_models.dart';
import 'package:mobile/src/registers/screens/register_form_screen.dart';
import 'package:mobile/src/router.dart';

import 'support/fake_server.dart';

const ownerId = '826d2283-c56e-4343-827f-b9c91e829169';
const otherId = '99999999-9999-4999-8999-999999999999';

/// Storage a phone can refuse to write, or fail to read.
class FaultyStore extends MemorySubmissionStore {
  bool full = false;
  bool locked = false;

  @override
  Future<List<PendingSubmission>> read() =>
      locked ? Future.error(StateError('locked')) : super.read();

  @override
  Future<void> write(List<PendingSubmission> all) =>
      full || locked ? Future.error(StateError('full')) : super.write(all);
}

/// One phone: storage that outlives the app, and a server to talk to.
class Phone {
  Phone(this.onPost) {
    server = FakeServer((request) async {
      if (offline) return const Lost();
      switch (request.path) {
        case '/auth/me':
          return Reply(200, identity(id: user, mustChangePassword: mustChange));
        case '/access/me':
          return const Reply(200, allPermissions);
        case '/auth/logout':
          return const Reply(204);
        case '/auth/login':
          return const Reply(200, {
            'kind': 'verify',
            'challenge': 'c',
            'expiresAt': '2099-01-01T00:00:00.000Z',
          });
        case '/auth/mfa/verify':
          return Reply(200, {...identity(id: user), 'token': 'token-$user'});
      }
      return onPost(request);
    });
  }

  Reply Function(Seen request) onPost;
  late final FakeServer server;
  final sessions = MemorySessionStore(signedIn());
  final journal = FaultyStore();
  String user = ownerId;
  bool offline = false;
  bool mustChange = false;
  late ProviderContainer app;

  /// Starts the app from what is in storage, as after being killed.
  Future<void> launch() async {
    app = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        transportProvider.overrideWithValue(server),
        sessionStoreProvider.overrideWithValue(sessions),
        submissionStoreProvider.overrideWithValue(journal),
      ],
    );
    addTearDown(app.dispose);
    app.listen(authControllerProvider, (_, _) {});
    app.listen(submissionsProvider, (_, _) {});
    await pumpEventQueue();
  }

  Future<void> signIn(String as) async {
    user = as;
    final auth = app.read(authControllerProvider.notifier);
    await auth.submitPassword(email: 'a@example.invalid', password: 'x');
    await auth.submitMfaCode('123456');
    await pumpEventQueue();
  }

  AuthState get auth => app.read(authControllerProvider);
  List<PendingSubmission> get waiting => app.read(submissionsProvider);
  SubmissionController get submissions =>
      app.read(submissionsProvider.notifier);

  Future<SubmissionOutcome> pay() => submissions.send(
    path: '/sales/receipts',
    body: const {'invoiceId': 'i', 'amount': '20'},
    label: 'Payment',
  );

  List<Map<String, dynamic>?> get sent =>
      server.posts('/sales/receipts').map((r) => r.body).toList();
}

const saved = Reply(201, {
  'data': {'id': 'r1'},
});

/// What the server answers when asked to give a request up.
Reply gaveUp(Seen request, {required bool committed}) => Reply(200, {
  'data': {
    'requestId': request.body!['requestId'],
    'committed': committed,
    'resultId': committed ? 'r1' : null,
  },
});

void main() {
  group('A posting with no known result', () {
    test('survives the app being killed and is finished once', () async {
      var reply = const Lost() as Reply;
      final phone = Phone((_) => reply);
      await phone.launch();
      expect(await phone.pay(), isA<SubmissionUnresolved>());

      phone.app.dispose();
      await phone.launch();
      expect(phone.waiting.single.label, 'Payment');

      reply = saved;
      expect(
        await phone.submissions.retry(phone.waiting.single),
        isA<SubmissionSaved>(),
      );
      expect(phone.sent, hasLength(2));
      expect(phone.sent[1], phone.sent[0]);
      expect(phone.waiting, isEmpty);
      expect(phone.journal.saved, isEmpty);
    });

    test('is written down before it is sent', () async {
      late final Phone phone;
      var onDisk = 0;
      phone = Phone((_) {
        onDisk = phone.journal.saved.length;
        return saved;
      });
      await phone.launch();
      await phone.pay();
      expect(onDisk, 1);
      expect(phone.journal.saved, isEmpty);
    });

    test('is kept through a session expiring, for the same person', () async {
      var reply = Reply.error(401, 'UNAUTHORIZED');
      final phone = Phone((_) => reply);
      await phone.launch();
      expect(await phone.pay(), isA<SubmissionUnresolved>());
      await pumpEventQueue();
      expect(phone.auth, isA<AuthSignedOut>());
      expect(phone.waiting, isEmpty);

      await phone.signIn(otherId);
      expect(phone.waiting, isEmpty, reason: 'belongs to someone else');

      await phone.app.read(authControllerProvider.notifier).signOut();
      await phone.signIn(ownerId);
      reply = saved;
      expect(
        await phone.submissions.retry(phone.waiting.single),
        isA<SubmissionSaved>(),
      );
      expect(phone.sent[1], phone.sent[0]);
    });

    test('is not promised to survive when storage refuses it', () async {
      var reply = const Lost() as Reply;
      final phone = Phone((_) => reply);
      await phone.launch();
      phone.journal.full = true;
      final lost = await phone.pay() as SubmissionUnresolved;
      expect(lost.keptOnDevice, isFalse);
      expect(phone.submissions.keptOnDevice, isFalse);

      // The key is still there, so trying again is the same request.
      expect(phone.waiting, hasLength(1));
      phone.journal.full = false;
      final again = await phone.submissions.retry(phone.waiting.single);
      expect(again, isA<SubmissionUnresolved>());
      reply = saved;
      await phone.submissions.retry(phone.waiting.single);
      expect(phone.sent.toSet().map((b) => '$b').toSet(), hasLength(1));
      expect(phone.waiting, isEmpty);
      expect(phone.submissions.keptOnDevice, isTrue);
    });

    test('is not erased by a new one when storage cannot be read', () async {
      final phone = Phone((_) => const Lost());
      await phone.launch();
      await phone.pay();
      final older = phone.journal.saved.single.requestId;

      phone.app.dispose();
      phone.journal.locked = true;
      await phone.launch();
      final next = await phone.pay() as SubmissionUnresolved;
      expect(next.keptOnDevice, isFalse);
      expect(phone.journal.saved.single.requestId, older);

      phone.journal.locked = false;
      final third = await phone.pay() as SubmissionUnresolved;
      expect(third.keptOnDevice, isTrue);
      expect(phone.journal.saved, hasLength(3));
      expect(phone.waiting.first.requestId, older);
    });

    test('is discarded only once the server will never record it', () async {
      var committed = true;
      final phone = Phone(
        (request) => request.path.endsWith('/discard')
            ? gaveUp(request, committed: committed)
            : const Lost(),
      );
      await phone.launch();
      await phone.pay();
      expect(await phone.submissions.discard(phone.waiting.single), isFalse);
      expect(phone.waiting, isEmpty);

      await phone.pay();
      committed = false;
      expect(await phone.submissions.discard(phone.waiting.single), isTrue);
      // A lookup cannot tell a dead request from one still on its way.
      expect(
        phone.server.seen.where(
          (r) => r.method == 'GET' && r.path.startsWith('/erp/requests/'),
        ),
        isEmpty,
      );

      await phone.pay();
      phone.offline = true;
      await expectLater(
        phone.submissions.discard(phone.waiting.single),
        throwsA(anything),
      );
      expect(phone.waiting, hasLength(1));
    });

    test('is kept when the server does not promise anything', () async {
      for (final reply in [
        Reply.error(404, 'NOT_FOUND'),
        Reply.error(503, 'DATABASE_UNAVAILABLE'),
        const Reply(200, {'ok': true}),
        const Reply(200, {
          'data': {'requestId': 'another', 'committed': false},
        }),
      ]) {
        final phone = Phone(
          (request) => request.path.endsWith('/discard') ? reply : const Lost(),
        );
        await phone.launch();
        await phone.pay();
        await expectLater(
          phone.submissions.discard(phone.waiting.single),
          throwsA(anything),
        );
        expect(phone.waiting, hasLength(1));
        expect(phone.journal.saved, hasLength(1));
      }
    });

    test('a lost answer to the discard leaves an entry that is safe', () async {
      final phone = Phone((_) => const Lost());
      await phone.launch();
      await phone.pay();
      await expectLater(
        phone.submissions.discard(phone.waiting.single),
        throwsA(anything),
      );
      phone.app.dispose();
      await phone.launch();
      phone.onPost = (_) => Reply.error(409, 'REQUEST_DISCARDED');
      expect(
        await phone.submissions.retry(phone.waiting.single),
        isA<SubmissionRejected>(),
      );
      expect(phone.waiting, isEmpty);
    });

    test('a refused retry does not trust that the first try is dead', () async {
      Future<(Phone, SubmissionOutcome)> refused(
        Reply Function(Seen) discard,
      ) async {
        final phone = Phone((_) => const Lost());
        await phone.launch();
        await phone.pay();
        phone.onPost = (request) => request.path.endsWith('/discard')
            ? discard(request)
            : Reply.error(409, 'INSUFFICIENT_FUNDS');
        return (phone, await phone.submissions.retry(phone.waiting.single));
      }

      var (phone, outcome) = await refused((r) => gaveUp(r, committed: false));
      expect(outcome, isA<SubmissionRejected>());
      expect(phone.waiting, isEmpty);
      // The first try got in between the refusal and the question.
      (phone, outcome) = await refused((r) => gaveUp(r, committed: true));
      expect((outcome as SubmissionSaved).data['id'], 'r1');
      expect(phone.waiting, isEmpty);
      (phone, outcome) = await refused((_) => const Lost());
      expect(outcome, isA<SubmissionUnresolved>());
      expect(phone.waiting, hasLength(1));
    });
  });

  group('What a failure proves', () {
    Future<(SubmissionOutcome, SubmissionOutcome)> twice(Reply second) async {
      final phone = Phone((_) => second);
      await phone.launch();
      final first = await phone.pay();
      phone.onPost = (_) => const Lost();
      final lost = await phone.pay() as SubmissionUnresolved;
      phone.onPost = (request) => request.path.endsWith('/discard')
          ? gaveUp(request, committed: false)
          : second;
      return (first, await phone.submissions.retry(lost.pending));
    }

    for (final (name, reply) in [
      ('a rejected form', Reply.error(400, 'VALIDATION_ERROR')),
      ('a business rule', Reply.error(409, 'INSUFFICIENT_STOCK')),
      ('a missing record', Reply.error(404, 'NOT_FOUND')),
    ]) {
      test('$name: not saved, first time or later', () async {
        final (first, later) = await twice(reply);
        expect(first, isA<SubmissionRejected>());
        expect(later, isA<SubmissionRejected>());
      });
    }

    for (final (name, reply) in [
      ('a server fault', Reply.error(500, 'INTERNAL_ERROR')),
      ('a database restart', Reply.error(503, 'DATABASE_UNAVAILABLE')),
      ('a request timeout', Reply.error(408, 'REQUEST_TIMEOUT')),
      ('a rate limit', Reply.error(429, 'RATE_LIMITED')),
      ('a transaction conflict', Reply.error(409, 'TRANSACTION_CONFLICT')),
      ('a proxy page', const Reply(404, 'not json from us')),
      ('an unreadable success', const Reply(201, {'ok': true})),
    ]) {
      test('$name: unknown, so it is kept', () async {
        final (first, later) = await twice(reply);
        expect(first, isA<SubmissionUnresolved>());
        expect(later, isA<SubmissionUnresolved>());
      });
    }

    test('lost access: final at first, unknown after a lost attempt', () async {
      final (first, later) = await twice(Reply.error(403, 'FORBIDDEN'));
      expect(first, isA<SubmissionRejected>());
      expect(later, isA<SubmissionUnresolved>());
    });
  });

  group('The session', () {
    test('MOB-04: being offline at launch does not sign anyone out', () async {
      final phone = Phone((_) => saved)..offline = true;
      await phone.launch();
      expect(phone.auth, isA<AuthUnconfirmed>());
      expect(phone.sessions.session, isNotNull);
      phone.offline = false;
      await phone.app.read(authControllerProvider.notifier).restore();
      expect(phone.auth, isA<AuthSignedIn>());
    });

    test('MOB-04: one person never sees another person’s rows', () async {
      final phone = Phone((request) => const Reply(200, null));
      phone.onPost = (request) => Reply(
        200,
        pageOf([
          {
            'id': phone.user,
            'name': 'Loaded for ${phone.user}',
            'notes': '',
            'isActive': true,
            'revision': 1,
          },
        ]),
      );
      await phone.launch();
      final list = masterListProvider(MasterKind.customers);
      phone.app.listen(list, (_, _) {});
      expect((await phone.app.read(list.future)).items.single.id, ownerId);
      await phone.app.read(authControllerProvider.notifier).signOut();
      await phone.signIn(otherId);
      expect((await phone.app.read(list.future)).items.single.id, otherId);
    });

    test('an administrator’s password lets them do one thing only', () async {
      final phone = Phone((_) => saved)..mustChange = true;
      await phone.launch();
      final auth = phone.auth as AuthSignedIn;
      expect(auth.identity.mustChangePassword, isTrue);
      expect(auth.permissions, isEmpty);
      // The server refuses this until the password is changed.
      expect(phone.server.seen.any((r) => r.path == '/access/me'), isFalse);
    });

    test('losing access takes effect without restarting the app', () async {
      final phone = Phone((_) => Reply.error(403, 'ACCESS_CHANGED'));
      await phone.launch();
      phone.mustChange = true;
      await phone.pay();
      await pumpEventQueue();
      expect((phone.auth as AuthSignedIn).identity.mustChangePassword, isTrue);
    });
  });

  testWidgets('NEW-03: editing an employee keeps their joining date', (
    tester,
  ) async {
    final phone = Phone(
      (_) => const Reply(200, {
        'data': {'id': 'e', 'name': 'Bilal'},
      }),
    );
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          transportProvider.overrideWithValue(phone.server),
          sessionStoreProvider.overrideWithValue(phone.sessions),
          submissionStoreProvider.overrideWithValue(phone.journal),
        ],
        child: const MaterialApp(
          home: RegisterFormScreen(
            kind: RegisterKind.employees,
            existing: Employee(
              id: 'e',
              name: 'Bilal',
              isActive: true,
              revision: 1,
              phone: '',
              address: '',
              joiningDate: '2021-03-04',
              designation: '',
              employmentType: '',
              notes: '',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('Save changes'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();
    final patch = phone.server.seen.firstWhere((r) => r.method == 'PATCH');
    expect(patch.body!['joiningDate'], '2021-03-04');
  });

  for (final (kind, path, name) in [
    (RegisterKind.employees, 'employees', 'employee'),
    (RegisterKind.expenseCategories, 'expense-categories', 'expense category'),
  ]) {
    testWidgets('a new $name whose answer was lost is one request', (
      tester,
    ) async {
      var reply = const Lost() as Reply;
      final phone = Phone((_) => reply);
      phone.journal.full = true;
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: [
            transportProvider.overrideWithValue(phone.server),
            sessionStoreProvider.overrideWithValue(phone.sessions),
            submissionStoreProvider.overrideWithValue(phone.journal),
          ],
          child: MaterialApp(home: RegisterFormScreen(kind: kind)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField).first, 'Bilal');
      // A focused field scrolls itself back into view.
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('Create'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.ensureVisible(find.text('Create'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Create'));
      // The form is busy behind the question, so it never settles.
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      // Storage is full, so nothing promises that it can wait.
      expect(find.textContaining('could not store the entry'), findsOneWidget);
      expect(find.text('Leave for later'), findsNothing);
      reply = saved;
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      final posts = phone.server.posts('/erp/registers/$path').toList();
      expect(posts, hasLength(2));
      expect(posts[0].body!['requestId'], isA<String>());
      expect(posts[1].body, posts[0].body);
      expect(posts[0].body!['name'], 'Bilal');
    });
  }

  test('NEW-04: everything the app links to is a real screen', () {
    final container = ProviderContainer(
      overrides: [
        sessionStoreProvider.overrideWithValue(MemorySessionStore()),
        submissionStoreProvider.overrideWithValue(MemorySubmissionStore()),
      ],
    );
    addTearDown(container.dispose);
    final router = container.read(routerProvider);
    for (final path in [
      for (final group in navGroups)
        for (final item in group.items) item.route,
      '/registers/accounts',
      '/registers/expense-categories',
      '/transactions/CONTRIBUTION',
      '/transactions/WITHDRAWAL',
      '/unconfirmed',
      '/receipts',
      '/receipts/1',
      '/customer-prices/1',
      '/inventory/opening',
      '/ledgers/accounts/1',
      '/transactions/detail/1',
      '/invoices/1',
    ]) {
      final RouteMatchList match = router.configuration.findMatch(
        Uri.parse(path),
      );
      expect(match.isError, isFalse, reason: path);
    }
    // Where the dashboard's Cash and Bank tiles used to point.
    expect(
      router.configuration.findMatch(Uri.parse('/ledgers/accounts')).isError,
      isTrue,
    );
  });
}
