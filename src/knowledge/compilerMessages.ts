/**
 * What to do about a message of the X++ compiler.
 *
 * `text` is the message as it stands in the resources of the compiler (xppc 7.0.8358.21,
 * Microsoft.Dynamics.AX.Framework.Xlnt.XppParser*.dll), so a pasted error is recognised
 * exactly instead of by words it shares with something else. `{0}` in `fix` is what the
 * compiler put in that place. `rule` names the validate_code rule that reports the same
 * defect without a build.
 *
 * tests/knowledge/compilerMessages.test.ts holds the entries against the messages that a
 * real build printed (tests/fixtures/compilerMessages.json, from `npm run oracle:recall`).
 */
export interface CompilerMessage {
  key: string;
  text: string;
  fix: string;
  rule?: string;
  topic?: string;
}

const m = (key: string, text: string, fix: string, extra: { rule?: string; topic?: string } = {}): CompilerMessage =>
  ({ key, text, fix, ...extra });

const COC = { topic: 'coc-authoring' };
const SIGNATURE = 'Read the exact header with get_object_info(objectType, name, options={method, include:"signature"}) and copy it without default values';

export const COMPILER_MESSAGES: readonly CompilerMessage[] = [
  // Parser
  m('ExpectedToken', "'{0}' expected.", 'A syntax error at or just before the reported place. With ";" look at the end of the previous statement; with "{" at a method that ends in ";" instead of a body; with ")" at an unclosed string or bracket'),
  m('IllegalToken', "Invalid token '{0}'.", 'X++ does not have "{0}" there. C# syntax is the usual cause: ?., ??, => and $"…" do not exist, and "? :" is an expression, not a statement', { rule: 'CS001' }),
  m('UnterminatedStringConstant', 'Unterminated string constant.', 'Close the string. A quote inside it is written \\" or put the text in the other kind of quotes. A backslash is written \\\\'),
  m('IllegalSemiColon', "Invalid use of ';'. Use '{ }' if an empty statement is intended.", 'Remove the ";" after if (…), while (…) or for (…), or write { } when nothing should happen', { rule: 'STM003' }),
  m('IllegalLocalDeclaration', "The declaration '{0}' cannot be used where a single statement is required.", 'Put { } around the declaration, or declare the variable before the if or the loop'),
  m('SwitchDefaultMustBeLast', 'A default part must be the last case item in the switch statement.', 'Move default: behind the last case', { rule: 'STM001' }),
  m('MultipleDefaultParts', 'Switch statements may not have multiple default parts.', 'Merge the two default parts', { rule: 'STM001' }),
  m('CaseLabelConflict', 'The label case {0} already occurs in this switch statement.', 'Remove the second case {0}, or merge the two', { rule: 'STM001' }),
  m('SwitchUnexpectedCaseType', 'The label case {0} type is {1}, expected type is {2}.', 'Write a case value of type {2}, the type of the switch expression'),
  m('FinallyMustBeLast', 'If a finally block is provided for a try / catch statement, it must appear after all catch blocks.', 'Move finally behind the last catch', { rule: 'STM005' }),
  m('IfMacroNotFollowedByEndif', "'#if' is not followed by a matching '#endif'.", 'Add #endif', { topic: 'macros' }),
  m('MacroNotDefined', "The macro '{0}' is not defined.", 'Include the macro library that defines it (#MacroLibraryName in the class declaration), or use a constant. A misspelled library name gives this message too', { topic: 'macros' }),
  m('MacroLibraryNotFound', "The macro library: '{0}' was not found.", 'Check the name with search(query="{0}"), and that the model references the package it is in', { topic: 'macros' }),
  m('IndexingMethodResult', 'Indexing the result of a method call is not supported.', 'Assign the result to a variable first. A container is read with conPeek(), a character of a string with subStr()'),
  m('IndexesOnlyOnArrayTypes', 'The array indexing syntax can only be applied to X++ array types. Use the SetValue and GetValue methods on managed array types.', 'Only X++ arrays have [ ]: read a character with subStr(s, pos, 1), a container with conPeek(c, pos), a .NET array with GetValue()', { rule: 'STR001' }),
  m('IllegalDate', "Date '{0}' does not denote a valid date.", 'A date literal is day\\month\\year: 31\\12\\2026', { topic: 'datetime-timezones' }),
  m('InvalidVariableNameXppKeyword', "'{0}' is an invalid name for a variable because it is an X++ keyword.", 'Rename the variable {0}', { rule: 'KW001', topic: 'reserved-words' }),
  m('InvalidParameterNameXppKeyword', "'{0}' is an invalid name for a parameter because it is an X++ keyword.", 'Rename the parameter, by convention _{0}', { rule: 'KW001', topic: 'reserved-words' }),
  m('InvalidFieldNameXppKeyword', "'{0}' is an invalid name for a field because it is an X++ keyword.", 'Rename the field {0}', { rule: 'KW001', topic: 'reserved-words' }),

  m('InterfaceMustBeEmpty', 'Interfaces cannot contain declarations or statements ({0}).', 'An interface has only method headers that end in ";": move fields to the classes that implement it', { topic: 'class-inheritance' }),
  m('ClassModifierOccursMoreThanOnce', "The class modifier '{0}' occurs more than once.", 'Remove the second {0}'),
  m('MethodModifierOccursMoreThanOnce', "The modifier '{0}' occurs more than once.", 'Remove the second {0}'),
  m('DuplicateModifiers', "Modifier '{0}' occurs more than once.", 'Remove the second {0}'),

  // Flow
  m('NotAllPathsReturn', "Not all paths return a value in '{0}'.", 'Add a return at the end of {0}(). An if without else, a switch without default and a while (true) loop do not count as returning', { rule: 'RET001' }),
  m('VoidMethodCannotReturnValue', 'A method body cannot return a value if the method is declared to return void.', 'Declare the return type, or write "return;" without a value', { rule: 'RET001' }),
  m('VoidReturnedFromMethodWithType', "An object of a type convertible to '{0}' is required.", 'Return a value of type {0}, or declare the method void', { rule: 'RET001' }),
  m('BreakStatementsOutsideLoopsOrCase', "'break' statements can occur only inside loops or in 'switch case' entries.", 'Use return to leave the method', { rule: 'STM002' }),
  m('ContinueStatementOutsideLoop', "'continue' statements are only allowed within loops.", 'Use return to leave the method', { rule: 'STM002' }),
  m('RetryOutsideCatch', "The keyword 'retry' cannot be used outside a 'catch' block.", 'Move retry into the catch block. It runs the try block again, so count the attempts with xSession::currentRetryCount()', { rule: 'STM002', topic: 'error-handling' }),
  m('IllegalRethrow', 'Rethrow statements (i.e. throw without an exception) can only be used in catch blocks', 'Outside a catch throw an exception: throw error("@Label")', { rule: 'STM002', topic: 'error-handling' }),
  m('ControlCannotLeaveFinally', 'Control cannot leave a finally block.', 'Remove return, break or continue from the finally block, and return after it', { topic: 'error-handling' }),
  m('InvalidThrownExceptionValue', 'The value thrown must either be a member of the Exception enum or be derived from System.Exception.', 'Throw an exception, not a text: throw error("@Label"), or throw error(strFmt("@Label", …))', { rule: 'STM004', topic: 'error-handling' }),
  m('CatchShouldSpecifyExceptionEnum', 'The type of an expression used in a catch statement must be an element of the Exception enumeration or must be derived from System.Exception.', 'Write catch (Exception::Error), or declare "System.Exception ex;" before the try and write catch (ex)', { topic: 'error-handling' }),
  m('InvalidClrExceptionVariableTypeUsage', 'Invalid usage of ClrErrorException variable type in catch operation. Use instead an Exception::CLRError enumeration value.', 'Write catch (Exception::CLRError) and read the exception with CLRInterop::getLastException()', { topic: 'dotnet-interop' }),
  m('UnreachableStatement', 'The statement is unreachable.', 'Remove the statement, or the return or throw in front of it'),
  m('TypeUsedMustBeDisposable', "'{0}' type used in a using statement must be implicitly convertible to 'System.IDisposable'.", 'using (…) works with .NET types that implement IDisposable; {0} does not, so declare it as an ordinary variable'),

  // Variables and types
  m('NotDeclared', "'{0}' is not declared.", 'The compiler found no variable, field, table, class or enum named {0} here. Check the spelling and the scope: a variable declared in { } ends with it. For an object use search(query="{0}"); for a member read the class with get_object_info'),
  m('AmbiguousScopedVariable', "A local variable named '{0}' cannot be declared in this scope because it would give a different meaning to '{0}', which is already used in a parent or current scope to denote something else.", 'X++ has no shadowing: {0} is declared already in this method. Rename one of them, or reuse the first'),
  m('AlreadyDefinedInContext', "The name '{1}' denotes a {0}, and cannot be reused in this context.", 'There is a {0} with this name already: rename the second one', { rule: 'MTH001' }),
  m('VarTypeRequiresInitializer', "The implicitly typed variable '{0}' requires a value to be assigned to it.", 'Give {0} a value where it is declared, or write its type instead of var', { rule: 'VAR001' }),
  m('NullInvalidForImplicitType', "The type of the variable '{0}' cannot be inferred from an assignment of null.", 'Write the type of {0} instead of var', { rule: 'VAR002' }),
  m('ConstFieldAssignment', "The const {0} '{1}' cannot be changed.", 'Remove const from {1}, or use another variable'),
  m('AssignmentOfThis', "Assignment to the 'this' variable is not allowed.", 'On a table buffer copy the fields with this.data(other); an object cannot replace itself'),
  m('PrmIsDefaultIllegal', 'The name of a default parameter must be passed to the prmIsDefault function.', 'prmIsDefault() takes the name of an optional parameter of the same method, not a local variable'),
  m('ImplicitConversionNotAllowed', "Cannot implicitly convert from type '{1}' to type '{0}'.", 'Convert the value: any2Str, str2Int, num2Str, int2Str, enum2Str, str2Date and the like. A number becomes an enum by plain assignment; there is no int2Enum', { topic: 'type-conversion-traps' }),
  m('ConversionNotAllowed', "Cannot convert from type '{0}' to type '{1}'.", 'The two types are not related: change the type of the variable, or read the value you need from {0}', { topic: 'type-conversion-traps' }),
  m('TypeConversionLosesPrecision', "The type conversion from '{0}' to '{1}' loses precision.", 'Only a warning, but digits are lost at run time: declare a {0}, or convert on purpose with any2Int()', { topic: 'type-conversion-traps' }),
  m('TypeConversionLosesRange', "The type conversion from '{0}' to '{1}' loses range.", 'Only a warning, but a large value overflows at run time. A RecId needs int64 or the EDT RecId', { topic: 'type-conversion-traps' }),
  m('TypeConversionLosesRangeAndPrecision', "The type conversion from '{0}' to '{1}' loses range and precision.", 'Only a warning, but the value is cut off at run time: declare a {0}, or round on purpose before the assignment', { topic: 'type-conversion-traps' }),
  m('ImplicitConversionFromDateToUtcDateTime', 'The implicit conversion from date to utcDateTime is not supported.', 'Use DateTimeUtil::newDateTime(<date>, <seconds>, <time zone>)', { topic: 'datetime-timezones' }),
  m('ImplicitConversionFromUtcDateTimeToDate', 'The implicit conversion from utcDateTime to date is not supported.', 'Use DateTimeUtil::date(<utcdatetime>); apply the user time zone first when the date is shown', { topic: 'datetime-timezones' }),
  m('InvalidOperationBetweenTypes', "Operator '{0}' cannot be applied to operands of type '{1}' and '{2}'.", 'Convert one side so that both have the same type'),
  m('IllegalTypesForOperator', "Types '{0}' and '{1}' are not compatible with operator '{2}'.", 'Convert one side. Text is put together with strFmt("%1 %2", a, b), which takes any type'),
  m('ErroneousUnaryMinusOperatorType', 'The unary minus operator can be applied only to numeric types.', 'Convert the operand to a number first'),
  m('IlegalTypesInLikeOperator', "Only 'str' type is supported in Like operator.", 'like compares strings: convert the operand, or use == or a range'),
  m('ExtensibleEnumInArithmetic', "Cannot use extensible enumerated type '{0}' in arithmetic.", 'The number behind a value of an extensible enum differs per installation. Compare with the enum values by name', { topic: 'extensible-enums' }),
  m('ExtensibleEnumInNonEqualityComparison', "Cannot use extensible enumerated type '{0}' in non-equality comparison.", 'Values of an extensible enum have no order, so < and > do not work. List the values: (x == E::A || x == E::B)', { topic: 'extensible-enums' }),
  m('ExtensibleEnumInComparisonAgainstNumericalValue', "Comparing a numerical value with extensible enum '{0}' will yield unexpected results. Extensible enum values are not deterministically assigned to a numerical value.", 'Compare with the enum value by name', { topic: 'extensible-enums' }),
  m('ExtensibleEnumInNumericalAssignment', "Assigning a numerical value to extensible enum '{0}' will yield unexpected results. Extensible enum values are not deterministically assigned to a numerical value.", 'Assign the enum value by name. symbol2Enum(enumNum(<Enum>), symbol) is the right way to read a stored symbol, although it gives this warning too', { topic: 'extensible-enums' }),
  m('CastFromExtensibleEnum', "Cast from extensible enum '{0}' to '{1}' potentially harmful and deprecated.", 'Store the symbol, not the number: enum2Symbol(enumNum(<Enum>), value)', { topic: 'extensible-enums' }),
  m('TypeInContainerNotSupported', "Instances of type '{0}' cannot be added to a container.", 'A container holds values, not objects. Use List, Map or Set with Types::Class, or pack the object: obj.pack()', { topic: 'xpp-collections' }),
  m('IsAsLeftHandSideMustBeClassOrTable', "The operand on the left side of the 'is' or 'as' operator must be a table, class, or form.", 'Use typeOf(x) == Types::… for a value type'),
  m('MultipleFieldAssignmentRHSMustBeContainer', 'The right side of a multiple assignment statement must be a container.', 'Write [a, b] = [1, 2], or a method that returns a container'),
  m('VoidTypeIllegal', "The 'void' type cannot be used for member declarations. 'void' can be a return type.", 'Give the parameter or field a real type', { rule: 'MTH001' }),
  m('ConstFieldInvalidInitializer', "The expression '{0}' being assigned to '{1}' must be constant.", 'A const takes a literal or another constant. For a value from a method use a readonly field set in new()', { rule: 'VAR001' }),

  // Names that do not exist
  m('TypeNotFound', "The name '{0}' does not denote a class, a table, or an extended data type.", 'Check it with search(query="{0}"). If it exists, the model does not reference its package: add it with d365fo_file(operation="add-module-reference"). A .NET type needs its full namespace'),
  m('ClassOrTableNotFound', "The name '{0}' does not designate a class or table.", 'Check it with search(query="{0}"). If it exists, the model does not reference its package: add it with d365fo_file(operation="add-module-reference")'),
  m('ClassNotFound', "Class '{0}' was not found. Are you missing a module reference?", 'Check it with search(query="{0}"). If it exists, add its package with d365fo_file(operation="add-module-reference")'),
  m('NoSuchFunction', "The name '{0}' does not denote a predefined function, a static method on the Global class nor a previously defined local function.", 'A method of the same class needs this.{0}(…), a static one ClassName::{0}(…). AX 2012 functions such as int2Enum and dateMin are gone', { rule: 'FN002', topic: 'runtime-functions' }),
  m('InvalidQualifier', "The qualifier '{0}' is not valid for field '{1}'.", 'Either the enum or class {0} does not exist, or it has no {1}. Read it with get_object_info(objectType="enum", name="{0}")'),
  m('TableDoesNotContainField', "Table '{0}' does not contain a field named '{1}'.", 'Read the fields with get_object_info(objectType="table", name="{0}"). A field of a table extension needs a reference to the package of the extension'),
  m('InvalidField', "{0} '{1}' does not contain a field named '{2}'.", 'Read the members of {1} with get_object_info; {2} is misspelled or inherited from a private declaration'),
  m('TableDoesNotContainIndex', "Table '{0}' does not contain an index named '{1}'.", 'Read the indexes with get_object_info(objectType="table", name="{0}"), or leave the index hint out: SQL Server chooses'),
  m('ClassDoesNotContainStaticMethod', "{0} '{1}' does not contain the static method '{2}'.", 'Read the methods of {1} with get_object_info; {2} is misspelled, inherited from another class, or an instance method'),
  m('ClassMethodStatic', "{0} '{1}' contains the static method '{2}' which must be qualified by using the separator '::' instead of '.'.", 'Write {1}::{2}(…)'),
  m('ClassMethodNotStatic', "{0} '{1}' contains the non-static method '{2}' which must be qualified by using the separator '.' instead of '::'.", 'Create an object first and call object.{2}(…). For a class with a factory: {1}::construct().{2}(…)'),
  m('QualifiedFieldIsStatic', "Use the '::' separator when referencing the static field '{0}::{1}'.", 'Write {0}::{1}'),
  m('QualifiedFieldIsConst', "Use the '::' separator when referencing the constant '{0}::{1}'.", 'Write {0}::{1}'),
  m('InvalidMethodCallWithNoParenthesis', "The method call to '{0}' requires the usage of parenthesis.", 'Write {0}()'),
  m('ConstructorCalledAsMethod', "A constructor cannot be called directly. Use the expression 'new {0}()' instead.", 'Write new {0}(), or {0}::construct() when the class has it'),
  m('AbstractClassCannotInstantiate', "Object could not be created because class '{0}' is abstract.", 'Create a subclass of {0}, or call its factory: extension_info lists the subclasses and construct() methods'),
  m('InterfaceCannotInstantiate', "Cannot create an instance of '{0}' because it is an interface.", 'Create a class that implements {0}'),
  m('ConstructorNotVisible', "The constructor for class '{0}' is not visible in this context due to the protection level of the class.", 'Use the factory of the class, usually {0}::construct() or {0}::new…()'),
  m('ExtensionClassCannotInstantiate', "Object could not be created because class '{0}' is an extension. Instantiate class '{1}' instead.", 'Write new {1}(): the methods of the extension are on it'),
  m('ParameterMissing', "'{0}{1}' is missing argument {2} of type '{3}'.", 'Add argument {2} of type {3}. For new without arguments look for a construct() factory'),
  m('ParameterExtra', "'{0}{1}' expects {2} argument(s), but {3} specified.", 'Pass {2} argument(s). Read the header with get_object_info(…, options={method, include:"signature"})'),
  m('ParameterMismatch', "Type mismatch in '{0}{1}' argument {2}. The expected type is '{3}', but the actual type is '{4}'.", 'Argument {2} must be of type {3}: convert the {4}, or pass another value', { topic: 'type-conversion-traps' }),
  m('PrivateMethodInaccessible', "Method '{1}' is private and can be called only from methods in '{0}'.", 'Use a public method of {0}. An extension class cannot reach a private method either'),
  m('ProtectedMethodInaccessible', "Method '{1}' is protected and can be called only from methods in '{0}', or from classes or tables that derive from '{0}'.", 'Call it from an [ExtensionOf] class of {0} or from a subclass'),
  m('PrivateFieldInaccessible', "Field '{0}' is private and can only be referenced from within the element in which it is declared.", 'Use the parm method of the field. An extension class cannot reach a private field either'),
  m('ProtectedFieldInaccessible', "Field '{0}' is protected and can only be referenced from within the inheritance hierarchy in which it is declared.", 'Fields are protected by default: use the parm method, or read it in an [ExtensionOf] class'),
  m('InternalMethodInaccessible', "Method '{0}' is internal and can be called only from within the same module or assembly.", 'Internal members belong to their package: look for a public method that does the same'),
  m('InternalClassInaccessible', "Class '{0}' is internal and is not accessible from the current module '{1}'.", 'Internal classes belong to their package: look for a public class or a factory. A module reference does not help'),
  m('IntrinsicArgDoesNotDenoteExistingMetadata', "The '{0}' argument of the '{2}' compile-time function does not specify a known {1}.", 'There is no {1} named {0}, or the model does not reference its package. Check with search(query="{0}")', { topic: 'intrinsic-functions' }),
  m('IntrinsicArgInstanceMethodDoesNotExist', "The instance method designated by argument '{0}' does not exist.", 'Check the method name; a static method needs staticMethodStr() or tableStaticMethodStr()', { topic: 'intrinsic-functions' }),
  m('IntrinsicArgStaticMethodDoesNotExist', "The static method designated by argument '{0}' does not exist.", 'Check the method name; an instance method needs methodStr() or tableMethodStr()', { topic: 'intrinsic-functions' }),
  m('IntrinsicArgCountWrong', "The intrinsic function '{0}' takes {1} arguments.", 'Pass {1} arguments', { rule: 'FN001', topic: 'intrinsic-functions' }),
  m('ObsoleteEntityUsageWithReason', "'{0}' is obsolete: '{1}'.", 'Use what the text names: {1}'),
  m('FormControlNotFound', "Form control '{0}' is not found in '{1}'.", 'Read the control names with get_object_info(objectType="form", name="{1}", options={searchControl:"{0}"})'),
  m('FormDataSourceNotFound', "Form data source '{0}' is not found in '{1}'", 'Read the data sources with get_object_info(objectType="form", name="{1}"). The name can differ from the table name'),
  m('ModuleMissingDependencies', 'The current model is missing the following references: {0}. Please add these references to the model manifest.', 'Add each one: d365fo_file(action="modify", objectType="model-descriptor", operation="add-module-reference", params:{moduleReference:"<Package>"})'),

  // select and set-based statements
  m('DuplicateSelectHint', "The selection hint '{0}' is given more than once.", 'Remove the second {0}', { topic: 'select-statement' }),
  m('DuplicateSelectField', "The selection field '{0}' cannot be given more than one time.", 'Remove the second {0} from the field list', { topic: 'select-statement' }),
  m('DuplicateGroupByField', "The Group By field '{0}' was given more than once.", 'Remove the second one from group by', { topic: 'select-statement' }),
  m('DuplicateOrderByField', "The Order By field '{0}' was given more than once.", 'Remove the second one from order by', { topic: 'select-statement' }),
  m('SelectHintInconsistentFirstOnly', 'No more than one FirstOnly hint can be provided.', 'Keep one of firstonly, firstonly10, firstonly100 and firstonly1000', { rule: 'SEL022', topic: 'select-statement' }),
  m('SelectHintInconsistencyOptimisticPessimistic', 'The optimisticLock, pessimisticLock, repeatableRead, and forUpdate hints are mutually exclusive.', 'Keep one lock hint. forupdate is the usual one', { rule: 'SEL019', topic: 'occ-unitofwork' }),
  m('MoreThanOneQualifiedOrderGroupClauseNotSupported', "When using qualified field names, statements can contain a maximum of one 'order by' clause and one 'group by' clause. When using unqualified field names, statements can either contain", 'Write one order by with table.field names for all joined tables, or one order by per table with plain field names', { topic: 'select-statement' }),
  m('TableReferenceBeforeJoin', "The table '{0}' is referenced before being joined. Move this reference after the table has been joined in the statement.", 'Move the condition into the where of the join that adds {0}', { topic: 'select-statement' }),
  m('InvalidOrderByField', "Column '{0}' is invalid in the ORDER BY clause because it is not contained in either an aggregate function or the GROUP BY clause.", 'Add {0} to group by, or remove it from order by', { topic: 'select-statement' }),
  m('UnBoundedStringInOrderByList', "Unbounded string field '{0}' is not allowed in an order by list.", 'A memo field cannot be sorted by; choose a field with a string size'),
  m('UnBoundedStringInGroupByList', "Unbounded string field '{0}' is not allowed in an group by list.", 'A memo field cannot be grouped by; choose a field with a string size'),
  m('ContainerLiteralInInExpression', "Container literals in 'in' expression are not supported. Declare container variable instead.", 'Assign the list to a container variable and write: where t.Field in values', { rule: 'SEL009', topic: 'select-statement' }),
  m('TypeMustBeContainer', "The parameter in a crosscompany clause must be a 'container' type.", "Write crosscompany : companies, with container companies = ['usmf', 'demf']", { topic: 'multi-company' }),
  m('NoJoinsInLookupExpressions', 'Data lookup statements cannot contain joins.', 'Write a normal select with buffers instead of (select …).Field', { rule: 'SEL015' }),
  m('AggregateFieldTypeMismatch', "The aggregate function '{0}' returns a numeric result, but field '{1}' is of type '{2}'.", 'sum and avg need a number field; count works on RecId, minof and maxof on other types', { topic: 'select-statement' }),
  m('SystemFieldsUpdateNotSupported', 'System fields may not be inserted or updated.', 'Leave RecId, RecVersion, DataAreaId and Partition out of the statement', { rule: 'SEL022', topic: 'set-based' }),
  m('UpdateRecordsetTernaryOperatorNotSupported', "The use of a ternary operator with the field '{0}' is not allowed in the update_recordset statement", 'Run two update_recordset statements, one per case, each with its own where', { topic: 'set-based' }),
  m('UpdateRecordsetOrderGroupByNotSupported', 'Order by and group by clauses are not allowed in update_recordset statements.', 'Remove the clause. To set a field from a sum, write the sums to a temporary table first and join that', { rule: 'SEL021', topic: 'set-based' }),
  m('DeleteStatementJoinsMustBeExistOrNotExists', 'Only exists or notexists joins are allowed in this context.', 'Write exists join instead of join', { rule: 'SEL013', topic: 'set-based' }),
  m('IllegalUseOfOrderByInDelete', 'The order by clause cannot be used on a delete_from statement.', 'Remove order by: a set-based delete has no order', { topic: 'set-based' }),
  m('InsertFieldListAndSelectionCountDoNotMatch', 'The count of fields being inserted into ({0}) differs from the count of fields being selected ({1}).', 'Select exactly {0} field(s), in the same order. The fields of joined tables count too', { rule: 'SEL022', topic: 'set-based' }),
  m('InsertFieldAlreadyListed', "Field '{0}' occurs more than once in the list of fields to insert.", 'Remove the second {0}', { rule: 'SEL022', topic: 'set-based' }),
  m('InsertIntoMapNotSupported', 'Maps cannot be updated.', 'Use the table instead of the map', { topic: 'set-based' }),
  m('InvalidCallUsingJoiningTable', "Invalid usage of joining table '{0}' in a method or function call in the setting clause.", 'setting is translated to SQL: compute the value in a while select, or keep it in a temporary table', { topic: 'set-based' }),
  m('InvalidUseOfUnselectedField', 'A field in the Setting clause is invalid because the field is not selected in at least one of the Join clauses, in the update_recordset statement.', 'Name the field in the join: join Field from buffer where …', { topic: 'set-based' }),
  m('InvalidUseOfFieldFromExistsJoin', "Attempt to use '{0}' field from an exists or notexists join in an illegal context.", 'An exists join returns no fields: use an inner join when you need {0}', { topic: 'select-statement' }),
  m('InvalidToUpdateViews', "The view '{0}' is not updatable.", 'Update the table behind the view'),
  m('InvalidComputedFieldAssignment', "Field '{0}' is a computed field and cannot be assigned to.", 'Set the fields that {0} is computed from', { topic: 'computed-columns' }),
  m('ReadOnlyFieldAssignment', "The {0} '{1}' is read only. A value cannot be assigned to it.", 'Set {1} where it is declared or in new()'),
  m('ChangeCompanyArgMustBeString', 'The argument given to the changeCompany statement must be of type string.', "Pass the company ID: changecompany ('usmf')", { topic: 'multi-company' }),

  // Class and method headers
  m('AbstractMethodInNonAbstractClass', "Method '{0}.{1}' cannot be declared abstract in a non-abstract class.", 'Make {0} abstract, or give {1}() a body', { rule: 'MTH003' }),
  m('AbstractMethodsMustBeEmpty', "Abstract methods define only a parameter profile. No body is allowed in method '{0}.{1}'.", 'Leave the body of {1}() empty: { }', { rule: 'MTH003' }),
  m('AbstractMethodCannotBePrivate', "The abstract method '{0}.{1}' cannot be private.", 'Make {1}() protected or public', { rule: 'MOD002' }),
  m('AbstractMethodCannotBeStatic', "The method '{0}.{1}' cannot be both abstract and static.", 'Remove static or abstract from {1}()', { rule: 'MOD002' }),
  m('AbstractMethodCannotBeFinal', "The abstract method '{0}.{1}' cannot be final.", 'Remove final from {1}()', { rule: 'MOD002' }),
  m('AbstractMethodNotImplemented', "Class '{0}' does not implement the abstract method '{1}' from the class '{2}'.", `Add {1}() to {0}, or make {0} abstract. ${SIGNATURE}`, { topic: 'class-inheritance' }),
  m('InterfaceMethodNotImplemented', "Class '{0}' does not implement the method '{1}' from the interface '{2}'.", 'Add {1}() to {0} as a public method with the parameters it has in {2}', { topic: 'class-inheritance' }),
  m('InterfaceMethodImpMustBePublic', "The method '{0}.{1}' must be public to implement the interface '{2}'.", 'Make {1}() public'),
  m('NoImplementParameterCount', "Method '{0} {1}.{2}{3}' does not implement method '{4} {5}.{6}{7}' because the parameter count must be {8} instead of {9}.", 'Write the parameters of {5}.{6}{7}'),
  m('InterfaceMethodMustBePublic', "The visiblity of an interface method is ignored. Either remove the specifier from '{0}.{1}', or make it public.", 'Make {1}() public', { rule: 'MOD002' }),
  m('InterfaceMethodCannotBeStatic', "The interface '{0}' cannot contain the method '{1}' because the method is static.", 'Remove static from {1}()', { rule: 'MOD002' }),
  m('InterfaceMethodCannotBeFinal', "The interface '{0}' cannot contain the method '{1}' because the method is final.", 'Remove final from {1}()', { rule: 'MOD002' }),
  m('NoNewInInterfaces', 'Constructors are not allowed in interfaces.', 'Remove new() from the interface', { rule: 'MOD002' }),
  m('MustBeInterface', "The name '{0}' that appears in an 'implements' list, or that extends an interface, must designate an interface.", '{0} is a class: write extends {0}, or name an interface'),
  m('CannotDeriveFromFinalClass', "Cannot derive from '{0}' because it is declared as final.", 'Extend its behaviour with an [ExtensionOf(classStr({0}))] class, or hold an instance of it', { topic: 'class-inheritance' }),
  m('CannotDeriveFromStaticClass', "Cannot derive from class '{0}' because it is static.", 'Call {0}::method() instead of inheriting'),
  m('InconsistentClassModifiers', "The class modifiers '{0}' and '{1}' are mutually exclusive.", 'Keep one of {0} and {1}', { rule: 'MOD002' }),
  m('InconsistentModifiers', "Conflicting modifiers '{0}'.", 'Keep one of them. Only "protected internal" is a pair, and display or edit is static only in an extension class', { rule: 'MOD002', topic: 'xpp-class-rules' }),
  m('NonStaticMethodInStaticClass', "The method '{0}' must be declared as static because it is declared in a static class.", 'Add static to {0}()', { rule: 'MTH003' }),
  m('NonStaticFieldInStaticClass', "The field '{0}' must be declared as static because it is declared in a static class.", 'Add static or const to {0}', { rule: 'MTH003' }),
  m('FinalMethodsCannotBeOverridden', 'Methods marked as final cannot be overridden.', 'Give the method another name, or call the final one from yours', { topic: 'class-inheritance' }),
  m('NoOverrideParameterTypes', "Method '{0} {1}.{2}{3}' does not override '{4} {5}.{6}{7}' because parameter {8} must be of type '{9}' instead of '{10}'.", 'Use the parameters of {5}.{6}{7}. X++ has no overloading, so a second {6}() with other parameters is not possible', { topic: 'class-inheritance' }),
  m('NoOverrideParameterCount', "Method '{0} {1}.{2}{3}' does not override '{4} {5}.{6}{7}' because the parameter count must be {8} instead of {9}.", 'Use the parameters of {5}.{6}{7}. X++ has no overloading, so a second {6}() with other parameters is not possible', { topic: 'class-inheritance' }),
  m('NoOverrideReturnType', "Method '{0} {1}.{2}{3}' does not override '{4} {5}.{6}{7}' because the return type must be '{8}' instead of '{9}'.", 'Return {8}, as {5}.{6}() does', { topic: 'class-inheritance' }),
  m('OverrideParameterMustBeOptional', "Parameter '{0}' of method '{1} {2}.{3}{4}' is required to be optional because it is optional in base class method '{5} {6}.{7}{8}'.", 'Give {0} the default value it has in {6}'),
  m('OverrideMoreRestrictive', "Method '{0}.{1}' cannot have a more restrictive visibility than the method '{2}.{3}' which it overrides.", 'Give {1}() the access modifier of {2}.{3}()', { topic: 'xpp-class-rules' }),
  m('DerivedMethodMustBeStatic', "Must use the keyword 'static' on method '{0}' that is derived from class '{1}' because the class has a static method of the same name.", 'Rename {0}(), or make it static'),
  m('PrivateMethodNotOverridable', "Method '{0}' is declared private on the base class '{1}' and may not be overridden.", 'Rename {0}(). When the base class is an interface, its methods end in ";" instead of { }: fix those first', { topic: 'class-inheritance' }),
  m('SuperNotAllowed', "A call to 'super()' is not allowed here.", 'No base class has this method. In a Chain of Command method write next instead of super'),
  m('ConstructorMustCallSuper', "Not all paths in the constructor call 'super()'.", 'Call super(…) as the first statement of new()'),
  m('CannotDeclareNewAsStatic', "A method named 'new' cannot be declared as static. To declare a static constructor, use 'typenew' instead.", 'Remove static, or write static void typeNew()', { rule: 'MTH002' }),
  m('ConstructorTypeShouldBeVoid', 'The constructor should always return void.', 'Write void new(…)', { rule: 'MTH002' }),
  m('TypeInitializerMustBeStatic', 'The type constructor must be static.', 'Write static void typeNew()', { rule: 'MTH002' }),
  m('TypeInitializerMustNotHaveParameters', 'The type constructor must not have parameters.', 'Write static void typeNew()', { rule: 'MTH002' }),
  m('NonDefaultParametersFollowDefaultParameters', "Non-default parameter '{0}' cannot follow default parameters.", 'Move {0} in front of the optional parameters, or give it a default value', { rule: 'MTH001' }),
  m('CannotUseThisFromStaticMethod', "'this' is not valid in a static method.", 'Pass the object as a parameter, or remove static', { rule: 'MTH003' }),
  m('VariableNotFound', "Variable '{0}' is not found in scope.", 'For this and super in a static method: remove static, or pass the object as a parameter. Otherwise {0} is misspelled or declared in another block'),
  m('AccessNonStaticField', "Instance field '{0}' is not accessible from static method '{1}'.", 'Make {0} static, or {1}() an instance method'),
  m('LocalFunctionDuplicateName', "The method '{0}' already contains a function named '{1}'.", 'Rename the second local function'),
  m('DisplayMethodWithArgs', 'Display methods can take only optional arguments, other than the first argument which can be a table.', 'Give every parameter a default value, except a first one that is a table', { rule: 'MTH004', topic: 'display-edit-methods' }),
  m('EditMethodInvalidArgCount', 'An edit method must have either 2 or 3 arguments.', 'Write (boolean _set, <type> _value), on a form data source (boolean _set, <Table> _record, <type> _value)', { rule: 'MTH004', topic: 'display-edit-methods' }),
  m('EditMethodArgOneMustBeBool', 'The first argument of an edit method must be boolean.', 'Write (boolean _set, <type> _value)', { rule: 'MTH004', topic: 'display-edit-methods' }),
  m('InvalidMethodNameLength', 'Method names must be no more than {0} characters.', 'Shorten the name to {0} characters'),
  m('ModelElementWithNameDifferentFromFileName', "The element must be named '{0}' instead of '{1}' to be consistent with its file name.", 'Rename the object with d365fo_file(operation="rename-object"), so that the file, <Name> and the declaration change together'),
  m('MethodNameInSourceDoesNotMatchXml', "The method name in the source code, '{0}', does not match the name in the XML file, '{1}'. Open and save the file in Visual Studio to fix the problem.", 'Replace the method with d365fo_file(operation="replace-method"), which writes the source and the name together'),
  m('InvalidDuplicateClassFieldName', "On class '{0}', the '{1}' field has been duplicated. This duplicate name could be caused by a merge conflict in the metadata file for this element.", 'Remove the second {1} from the declaration of {0}'),

  // Chain of Command and extension classes
  m('ChainOfCommandNextCallMustBeUnconditioned', "Call to 'next' should be done only once and unconditionally.", 'Call next once, outside if, loops and switch and before any return. Keep the result in a variable and decide after the call. try/catch/finally around it is allowed', { rule: 'COC004', ...COC }),
  m('ChainOfCommandNextCallMustExist', 'Chain of command method must contain one next call.', 'The extended type has this method, so yours wraps it: call next <method>(<all parameters>) exactly once, outside any condition, and return its value. If you meant a method of your own, give it another name', { rule: 'COC004', ...COC }),
  m('ChainOfCommandNextCallNameMismatch', "The name of next call '{0}' should match its extension method name '{1}'.", 'Write next {1}(…)', { rule: 'COC007', ...COC }),
  m('NextCallParamtersMismatch', 'Next call must include all parameters of the base method, including any optional parameters.', 'Pass every parameter of the wrapper on to next', { rule: 'COC007', ...COC }),
  m('ChainOfCommandReturnTypeMismatch', "Method '{0}' cannot be used as a chain of command because the return type must be '{1}' instead of '{2}'.", 'Return {1} from {0}()', COC),
  m('ChainOfCommandParameterMismatch', "Method '{0}' cannot be used as a chain of command because parameter '{1}' must be of type '{2}' instead of '{3}'.", 'Declare parameter {1} as {2}', COC),
  m('ChainOfCommandParameterCountMismatch', "The augmented class '{0}' provides a method by this name, but this method cannot be used as a chain of command method since the parameter profile does not match the original method.", `The parameters differ from those in {0}. ${SIGNATURE}`, COC),
  m('ChainOfCommandMethodAccessModifierMismatch', "The access modifier of chain of command method '{0}' is not same as its target method.", `Give {0}() the access modifier of the original. ${SIGNATURE}`, COC),
  m('ChainOfCommandMethodStaticModifierMismatch', "The chain of command method '{0}' must be static since its extension target is static.", 'Add static to {0}()', COC),
  m('ChainOfCommandMethodNoSupportDefaultParameter', 'Default parameter values on chain of command methods may not be provided on the corresponding extension methods. Make the parameter on the extension method non-default, omitting the default value.', 'Remove "= …" from the parameters of the wrapper', { rule: 'COC001', ...COC }),
  m('ChainOfCommandMethodOnNonWrappable', "Method '{0}' can not be wrapped because it has been set with attribute Wrappable = false in the augmented class '{1}'.", 'A final method gives this message too. {0}() cannot be wrapped: look for a delegate, a method that calls it, or a pre/post handler with extension_info(target="{1}")', COC),
  m('ChainOfCommandMethodMustBeProtectedOrPublic', "The method '{0}' can not be used as chain of command method because its target method is not protected or public in class '{1}'.", '{0}() is private in {1}. Wrap the public or protected method that calls it', COC),
  m('ChainOfCommandInInternalMethodIsNotSupported', "Chain of command is not supported on method '{0}' because it is internal or marked as InternalUseOnly.", '{0}() is internal. Wrap a public or protected method that calls it, or use a delegate', COC),
  m('InvalidNextCall', "The next method cannot be invoked in method '{0}' because it's not a Chain Of Command Method.", 'The extended type has no method {0}, so there is nothing to call. Check the name and the target of [ExtensionOf], or remove next when {0}() is a method of your own', COC),
  m('DelegateNotSupportedInExtensionClass', 'Delegates are not supported on extension classes.', 'Declare the delegate in a class of your own', { rule: 'EXT002', ...COC }),
  m('InvalidExtensionConstructorWithParameters', 'An extension class can only have a parameterless constructor.', 'Remove the parameters of new(), or the whole method', { rule: 'EXT002', ...COC }),
  m('NotCoCProtectedMethodInExtensionClass', "Can't define protected method {0}() in a final class {1}. Only protected methods which are used in ChainOfCommand are allowed.", 'Make {0}() private or public. If it should wrap a method, call next in it', COC),
  m('ExtensionClassMustBeFinal', "The extension class '{0}' must be final.", 'Write final class {0}', { rule: 'COC002', ...COC }),
  m('InvalidExtensionClassName', "Invalid extension class name '{0}'. The class name should end with '_Extension'.", 'Rename {0} so that it ends with _Extension', { rule: 'COC003', ...COC }),
  m('ExtensionClassCanNotInherit', 'An extension class cannot inherit from another class.', 'Remove extends; put shared code in a class of its own', { rule: 'EXT002', ...COC }),
  m('ExtensionClassCanNotImplementInterface', 'An extension class cannot implement an interface.', 'Remove implements. An extension cannot add an interface to a class: write a subclass or a wrapper class', { rule: 'EXT002', ...COC }),
  m('ExtensionFieldsShouldNotBeProtected', 'Fields defined on an extension can only be private, internal or public, but not protected.', 'Make the field private', { rule: 'EXT002', ...COC }),
  m('ExtensionOfWithStateSupportedOnlyOnClassesAndForms', 'Fields on an extension class is only supported if the ExtensionOf attribute is used on a class or a form.', 'An extension of a table, view, map or entity has no fields, not even const ones. Add a table field with a table extension, or keep the value in a class', { rule: 'EXT002', ...COC }),
  m('ExtensionClassesMustBeStaticAndPublic', "Extension class '{0}' must be static and public or internal.", 'A class named …_Extension needs [ExtensionOf(…)] and final, or it is a class of extension methods and must be static', { rule: 'EXT001', ...COC }),
  m('ExtensionTargetClassCannotBeInternal', "Class '{1}' is internal in model '{2}' and cannot be extended by class '{0}' in model '{3}'.", '{1} cannot be extended from another package. Extend a public class that uses it', COC),

  // Event handlers and attributes
  m('DataEventHandlerMustBeStatic', "Method '{0}' must be static to subscribe to a data event.", 'Write public static void {0}(Common _sender, DataEventArgs _e)', { rule: 'EVT004', topic: 'event-handlers' }),
  m('DataEventHandlerMustBePublic', "Method '{0}' must be publicly-accessible to subscribe to a data event.", 'Make {0}() public', { rule: 'EVT004', topic: 'event-handlers' }),
  m('DataEventHandlerParameterMismatch', "Method '{0}' does not have parameters matching data events. Data event handlers must have first parameter of table buffer as Common and a second parameter of DataEventArgs for arguments.", 'Write (Common _sender, DataEventArgs _e) and convert inside: CustTable custTable = _sender as CustTable; ValidateEventArgs args = _e as ValidateEventArgs', { rule: 'EVT004', topic: 'event-handlers' }),
  m('DavaEventHandlerMustHaveVoidReturnType', "Data event handler method '{0}' must be of void return type.", 'Make {0}() void. A validation answers with ValidateEventArgs.parmValidateResult(false)', { rule: 'EVT004', topic: 'event-handlers' }),
  m('DataEventHandlerTableIntrinsicParameterError', 'DataEventHandler attribute must specify table with the tablestr intrinsic function.', 'Write [DataEventHandler(tableStr(<Table>), DataEventType::…)]', { rule: 'EVT004', topic: 'event-handlers' }),
  m('FormEventHandlerParameterMismatch', "Method '{0}' does not have parameters matching form events. Form event handlers must have first parameter of form as xFormRun and a second parameter of FormEventArgs for arguments.", 'Write (xFormRun _sender, FormEventArgs _e). FormRun as the type does not compile', { rule: 'EVT004', topic: 'form-event-handlers' }),
  m('FormEventHandlerMustBeStatic', "Method '{0}' must be static to subscribe to a form event.", 'Add static to {0}(). Only a class with [ExtensionOf(formStr(…))] can handle form events in instance methods', { rule: 'EVT004', topic: 'form-event-handlers' }),
  m('FormEventHandlerMustBePublic', "Method '{0}' must be publicly-accessible to subscribe to a form event.", 'Make {0}() public', { rule: 'EVT004', topic: 'form-event-handlers' }),
  m('FormDataSourceEventHandlerParameterMismatch', "Method '{0}' does not have parameters matching form events. Form data source event handlers must have first parameter of form as FormDataSource and a second parameter of FormDataSourceEventArgs for", 'Write (FormDataSource _sender, FormDataSourceEventArgs _e)', { rule: 'EVT004', topic: 'form-event-handlers' }),
  m('FormControlEventHandlerParameterMismatch', "Method '{0}' does not have parameters matching form events. Form control event handlers must have first parameter of form as FormControl and a second parameter of FormControlEventArgs for", 'Write (FormControl _sender, FormControlEventArgs _e); the type of the control does not compile there', { rule: 'EVT004', topic: 'form-event-handlers' }),
  m('InvalidMethodEventHandlerSignatureArgs', "Method '{0} {1}.{2}{3}' cannot be used as an event handler for method '{4} {5}.{6}{7}' because the event handler must have exactly one argument of type XppPrePostArgs.", 'Write public static void {2}(XppPrePostArgs _args) and read the values with _args.getArg()', { topic: 'event-handlers' }),
  m('InvalidPrePostTargetNotHookable', "Method '{0} {1}.{2}{3}' cannot be subscribed to by a Pre- or Post-method event handler. The target is marked with attribute Hookable set to 'false'", '{2}() is closed to handlers and to Chain of Command: look for a delegate or a method that calls it', { topic: 'event-handlers' }),
  m('InvalidPrePostTarget', "Method '{0} {1}.{2}{3}' cannot be subscribed to by a Pre- or Post-method event handler. The target must be a public, non-abstract, X++ method.", 'Wrap a protected method with Chain of Command. A private one is out of reach', { topic: 'event-handlers' }),
  m('SubscribestoAttributeMustTargetDelegate', "The '{0}' attribute identifies a handler a method. Use the 'SubscribesTo' attribute if you require handler for delegate.", 'Write [SubscribesTo(classStr(…), delegateStr(…))]', { rule: 'EVT004', topic: 'event-handlers' }),
  m('SubscribesToAttributeWithMethod', "The 'SubscribesTo' attribute identifies a handler a delegate. Use the 'PreHandlerFor' or 'PostHandlerFor' attributes if you require pre and post handlers for methods.", 'For a method write [PostHandlerFor(classStr(…), methodStr(…))]', { rule: 'EVT004', topic: 'event-handlers' }),
  m('SubscribesToAttributeMethodName', "The second argument to the '{0}' attribute must use the intrinsic function '{1}'.", 'Name the member with an intrinsic, not a string: delegateStr(<Class>, <delegate>) for SubscribesTo, methodStr or staticMethodStr for a pre or post handler', { rule: 'EVT004', topic: 'event-handlers' }),
  m('EventHandlerInClassExtension', 'Adding event handlers in extension classes is not recommended, please use instead a regular X++ class for that purpose.', 'Only a warning. Move the handler to an ordinary class of its own', { topic: 'event-handlers' }),
  m('SubscribesToAttributeElementName', "The first argument to the '{0}' attribute must use the appropriate intrinsic function classstr, tablestr, formstr or querystr.", 'Write classStr(<Class>) instead of a string', { rule: 'EVT004', topic: 'event-handlers' }),
  m('InvalidEventHandlerParameterMismatch', "Method '{0} {1}::{2}{3}' cannot be used as an event handler for '{4} {5}.{6}{7} because parameter {8} must be of type '{9}' instead of '{10}'.", 'Declare parameter {8} as {9}: a subscriber has the parameters of the delegate', { topic: 'event-handlers' }),
  m('InvalidEventHandlerReturnType', "Method '{0} {1}::{2}{3}' cannot be used as an event handler for '{4} {5}.{6}{7} because the return type must be '{8}' instead of '{9}'.", 'Make {2}() {8}. A result goes back through an EventHandlerResult parameter', { rule: 'EVT004', topic: 'event-handlers' }),
  m('CannotAssignInstanceEventHandlersToStaticDelegates', "Instance event handler cannot be assigned to static delegate '{0}'.", 'Subscribe with a static method: += eventhandler(MyClass::handler)', { topic: 'event-handlers' }),
  m('MetadataEventHandlerIsNotStatic', "Event handler '{0}.{1}' must be static.", 'Add static to {1}()', { rule: 'EVT004', topic: 'event-handlers' }),
  m('MetadataEventHandlerIsNotPublic', "Event handler '{0}.{1}' must be public.", 'Make {1}() public', { rule: 'EVT004', topic: 'event-handlers' }),
  m('DataMemberAttributeSpecificationError', "The attribute 'DataMemberAttribute' can be specified on a parm method only if the method takes one optional parameter whose type matches the return type of the method.", 'Write public T parmX(T _x = x) { x = _x; return x; }', { rule: 'ATTR004', topic: 'sysoperation' }),
  m('ReplaceableAttributeOnFinal', "The final method '{0}' can never be replaced, so the usage of 'Replaceable' attribute in this context is invalid.", 'Remove final or [Replaceable] from {0}()', { rule: 'ATTR004' }),
  m('ReplaceableAttributeOnPrivate', "The private method '{0}' can never be replaced, so the usage of 'Replaceable' attribute in this context is invalid.", 'Make {0}() protected or public, or remove [Replaceable]', { rule: 'ATTR004' }),
  m('DuplicatedAttribute', "The attribute '{0}' on '{1}' is a duplicate.", 'Remove the second [{0}] from {1}'),
  m('UserAttributeNotDerivedFromSysAttribute', "The name '{0}' denotes a class that is not derived from the 'SysAttribute' class.", 'Let {0} extend SysAttribute, or check the name of the attribute', { topic: 'attributes-authoring' }),
];

const PLACEHOLDER = /\{(\d+)\}/g;

interface Matcher { entry: CompilerMessage; literals: string[]; pattern: RegExp; places: number[]; weight: number }

let matchers: Matcher[] | undefined;

/**
 * The message text as a pattern. A `{n}` in quotes ends at the quote, one directly before
 * another `{n}` ("{6}{7}", a name and its parameters) is a name.
 */
function matcherOf(entry: CompilerMessage): Matcher {
  const places: number[] = [];
  const parts = entry.text.split(PLACEHOLDER);
  const literals = parts.filter((_, i) => i % 2 === 0);
  let quoted = false;
  const source = parts.map((part, i) => {
    if (i % 2 === 1) {
      places.push(Number(part));
      if (parts[i + 1] === '') return '([\\w.]*)';
      // Parameters can have a default value, and that one its own quotes.
      return quoted && parts[i - 1] !== '' ? "([^'\\n]*?)" : '([^\\n]*?)';
    }
    if ((part.match(/'/g)?.length ?? 0) % 2 === 1) quoted = !quoted;
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, ' ');
  }).join('');
  return { entry, literals: literals.map(l => l.replace(/\s+/g, ' ').toLowerCase()), pattern: new RegExp(source, 'i'), places, weight: literals.join('').length };
}

/**
 * The entry whose message stands in `errorText`, with the names of that message filled in.
 * A message can contain another one ("X is not declared" inside a longer text), so the one
 * with the most literal text wins.
 */
export function findCompilerMessage(errorText: string): { entry: CompilerMessage; fix: string } | undefined {
  matchers ??= COMPILER_MESSAGES.map(matcherOf).sort((a, b) => b.weight - a.weight);
  // A pasted build log is not one message; its first lines are enough to name one.
  const text = errorText.slice(0, 4000).replace(/[^\S\n]+/g, ' ');
  const lower = text.toLowerCase();
  for (const { entry, literals, pattern, places } of matchers) {
    if (!literals.every(literal => lower.includes(literal))) continue;
    const found = pattern.exec(text);
    if (!found) continue;
    const values = new Map(places.map((place, i) => [place, found[i + 1]]));
    return { entry, fix: entry.fix.replace(PLACEHOLDER, (all, n: string) => values.get(Number(n)) ?? all) };
  }
  return undefined;
}
